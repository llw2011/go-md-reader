package server

import (
	"encoding/base64"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"go-md-reader/converter"
	"go-md-reader/dialog"
	"go-md-reader/parser"
)

const maxDecodedBinaryBytes = 64 << 20

// maxReadableFileBytes caps documents loaded into the viewer/editor to keep memory bounded.
const maxReadableFileBytes = 64 << 20

func fileExceedsReadLimit(size int64) bool {
	return size > maxReadableFileBytes
}

// imageExtensionAllowlist lists files that are rendered by the read-only image viewer.
var imageExtensionAllowlist = map[string]bool{
	".png": true, ".jpg": true, ".jpeg": true, ".gif": true, ".webp": true,
	".bmp": true, ".ico": true, ".svg": true, ".avif": true,
}

// GetFile reads, converts, and parses the currently active disk or memory document.
func (s *Server) GetFile() DocumentResponse {
	s.mu.RLock()
	isMemory := s.isMemoryOnly
	filePath := s.currentFilePath
	memName := s.memoryFileName
	memContent := s.memoryContent
	modTime := s.lastModTime
	fileSize := s.fileSize
	docSeq := s.docSeq
	s.mu.RUnlock()

	if !isMemory && filePath == "" {
		return DocumentResponse{HasFile: false, DocSeq: docSeq}
	}

	var rawContent []byte
	var displayName string
	var displayPath string

	if isMemory {
		if fileExceedsReadLimit(int64(len(memContent))) {
			return DocumentResponse{
				HasFile:       true,
				DocSeq:        docSeq,
				Filename:      memName,
				Filepath:      "(拖拽导入内容)",
				LoadErrorKind: "toolarge",
				LoadError:     "文件超过 64 MB 上限",
			}
		}
		rawContent = memContent
		displayName = memName
		displayPath = "(拖拽导入内容)"
	} else {
		displayName = filepath.Base(filePath)
		displayPath = filePath
		info, statErr := os.Stat(filePath)
		if statErr == nil && fileExceedsReadLimit(info.Size()) {
			return DocumentResponse{
				HasFile:       true,
				DocSeq:        docSeq,
				Filename:      displayName,
				Filepath:      displayPath,
				LoadErrorKind: "toolarge",
				LoadError:     "文件超过 64 MB 上限",
			}
		}
		if statErr == nil && imageExtensionAllowlist[strings.ToLower(filepath.Ext(filePath))] {
			return DocumentResponse{
				HasFile:  true,
				DocSeq:   docSeq,
				Filename: displayName,
				Filepath: displayPath,
				FileSize: fileSize,
				ModTime:  modTime.Format("2006-01-02 15:04:05"),
				IsImage:  true,
				ImageURL: "media/" + url.PathEscape(displayName),
			}
		}
		var err error
		rawContent, err = os.ReadFile(filePath)
		if err != nil {
			kind := "other"
			if errors.Is(err, fs.ErrNotExist) {
				kind = "notfound"
			} else if errors.Is(err, fs.ErrPermission) {
				kind = "denied"
			}
			return DocumentResponse{
				HasFile:       true,
				DocSeq:        docSeq,
				Filename:      displayName,
				Filepath:      displayPath,
				LoadErrorKind: kind,
				LoadError:     err.Error(),
			}
		}
	}

	convResult := converter.ConvertToMarkdown(displayName, rawContent)
	finalMarkdown := []byte(convResult.Markdown)

	// Plain text/Markdown documents remember their source encoding and line endings so
	// saving writes back the same format instead of silently converting to UTF-8/LF.
	encoding := ""
	eol := ""
	if !convResult.IsConverted {
		decoded, enc := converter.DecodeText(rawContent)
		encoding = enc
		eol = converter.DetectEOL(decoded)
	}

	result, err := s.parser.Parse(finalMarkdown)
	if err != nil {
		return DocumentResponse{
			HasFile:       true,
			DocSeq:        docSeq,
			Filename:      displayName,
			Filepath:      displayPath,
			LoadErrorKind: "parse",
			LoadError:     err.Error(),
		}
	}

	return DocumentResponse{
		HasFile:     true,
		DocSeq:      docSeq,
		Filename:    displayName,
		Filepath:    displayPath,
		HTML:        result.HTML,
		TOC:         result.TOC,
		WordCount:   result.WordCount,
		LineCount:   len(strings.Split(string(finalMarkdown), "\n")),
		FileSize:    fileSize,
		ModTime:     modTime.Format("2006-01-02 15:04:05"),
		IsMemory:    isMemory,
		IsConverted: convResult.IsConverted,
		FormatNote:  convResult.FormatNote,
		RawContent:  string(finalMarkdown),
		Encoding:    encoding,
		EOL:         eol,
	}
}

// GetSiblings lists supported readable files in the active directory.
func (s *Server) GetSiblings() SiblingsResponse {
	s.mu.RLock()
	dir := s.currentDir
	curPath := s.currentFilePath
	s.mu.RUnlock()

	if dir == "" {
		return SiblingsResponse{Dir: "", Files: []SiblingItem{}}
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		return SiblingsResponse{Dir: dir, Files: []SiblingItem{}}
	}

	supportedExts := map[string]bool{
		".md": true, ".markdown": true, ".txt": true,
		".docx": true, ".doc": true,
		".xlsx": true, ".xls": true, ".csv": true, ".tsv": true,
		".pptx": true, ".epub": true, ".html": true, ".htm": true,
		".json": true, ".yaml": true, ".yml": true,
		".png": true, ".jpg": true, ".jpeg": true, ".gif": true, ".webp": true,
		".bmp": true, ".ico": true, ".svg": true, ".avif": true,
	}

	list := make([]SiblingItem, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		ext := strings.ToLower(filepath.Ext(e.Name()))
		if !supportedExts[ext] {
			continue
		}
		full := filepath.Join(dir, e.Name())
		var sz int64
		if info, err := e.Info(); err == nil {
			sz = info.Size()
		}
		list = append(list, SiblingItem{
			Name:      e.Name(),
			Path:      full,
			Ext:       ext,
			Size:      sz,
			IsCurrent: strings.EqualFold(full, curPath),
		})
	}

	sort.Slice(list, func(i, j int) bool {
		return strings.ToLower(list[i].Name) < strings.ToLower(list[j].Name)
	})

	return SiblingsResponse{Dir: dir, Files: list}
}

// PreviewMarkdown renders raw Markdown for live editor preview.
func (s *Server) PreviewMarkdown(req ContentRequest) (PreviewResponse, error) {
	res, err := s.parser.Parse([]byte(req.Content))
	if err != nil {
		return PreviewResponse{}, err
	}
	return PreviewResponse{
		HTML:      res.HTML,
		TOC:       res.TOC,
		WordCount: res.WordCount,
	}, nil
}

// HTMLToMarkdown converts pasted rich HTML (web pages, Word) into Markdown for the editor.
func (s *Server) HTMLToMarkdown(req HTMLToMarkdownRequest) (HTMLToMarkdownResponse, error) {
	const maxHTMLBytes = 2 << 20
	if len(req.HTML) > maxHTMLBytes {
		return HTMLToMarkdownResponse{}, errors.New("粘贴的 HTML 内容过大")
	}
	md, err := converter.HTMLToMarkdown(req.HTML)
	if err != nil {
		return HTMLToMarkdownResponse{}, fmt.Errorf("HTML 转 Markdown 失败: %w", err)
	}
	return HTMLToMarkdownResponse{OK: true, Markdown: strings.TrimSpace(md)}, nil
}

// FormatMarkdown normalizes Markdown structure and bilingual spacing and returns refreshed HTML.
func (s *Server) FormatMarkdown(req FormatRequest) (FormatResponse, error) {
	opts := parser.FormatOptions{}
	if req.Options != nil {
		opts = *req.Options
	} else {
		opts.Prose = strings.HasSuffix(strings.ToLower(req.Filename), ".txt") || parser.LooksLikeChineseProse(req.Content)
	}
	formatted := parser.FormatMarkdownWithOptions(req.Content, opts)
	res, err := s.parser.Parse([]byte(formatted))
	if err != nil {
		return FormatResponse{}, err
	}
	return FormatResponse{
		OK:        true,
		Content:   formatted,
		Changed:   formatted != strings.ReplaceAll(strings.ReplaceAll(req.Content, "\r\n", "\n"), "\r", "\n"),
		HTML:      res.HTML,
		TOC:       res.TOC,
		WordCount: res.WordCount,
	}, nil
}

// OpenDocument handles dialog, disk-path, text-content, and base64-binary document opening.
func (s *Server) OpenDocument(req OpenRequest) (OpenResponse, error) {
	switch req.Mode {
	case "dialog":
		selectedPath, err := dialog.SelectMarkdownFile()
		if err != nil {
			return OpenResponse{Opened: false, Error: err.Error()}, nil
		}
		if selectedPath == "" {
			return OpenResponse{Opened: false}, nil
		}
		s.setCurrentFile(selectedPath, false)
		return OpenResponse{OK: true, Opened: true, Path: selectedPath}, nil

	case "path":
		if strings.TrimSpace(req.Path) == "" {
			return OpenResponse{}, errors.New("文件路径不能为空")
		}
		info, err := os.Stat(req.Path)
		if err != nil || info.IsDir() {
			return OpenResponse{}, errors.New("文件不存在或无法访问")
		}
		s.setCurrentFile(req.Path, false)
		return OpenResponse{OK: true, Opened: true, Path: req.Path}, nil

	case "relative":
		rawPath := strings.TrimSpace(req.Path)
		if rawPath == "" {
			return OpenResponse{}, errors.New("链接路径不能为空")
		}
		s.mu.RLock()
		curDir := s.currentDir
		s.mu.RUnlock()
		if curDir == "" {
			return OpenResponse{}, errors.New("当前文档没有本地目录上下文")
		}
		decoded, err := url.PathUnescape(rawPath)
		if err != nil {
			decoded = rawPath
		}
		rel := filepath.FromSlash(decoded)
		resolved := rel
		if !filepath.IsAbs(resolved) {
			resolved = filepath.Join(curDir, rel)
		}
		info, err := os.Stat(resolved)
		if err != nil || info.IsDir() {
			return OpenResponse{}, errors.New("找不到链接指向的本地文件")
		}
		s.setCurrentFile(resolved, false)
		return OpenResponse{OK: true, Opened: true, Path: resolved}, nil

	case "content":
		// Empty content is allowed: a blank tab is a valid unsaved document.
		name := strings.TrimSpace(req.Name)
		if name == "" {
			name = "未命名文档.md"
		}
		s.setMemoryContent(name, []byte(req.Content), false)
		return OpenResponse{OK: true, Opened: true}, nil

	case "binary":
		if req.DataBase64 == "" {
			return OpenResponse{}, errors.New("上传文件内容为空")
		}
		data, err := base64.StdEncoding.DecodeString(req.DataBase64)
		if err != nil || len(data) == 0 || len(data) > maxDecodedBinaryBytes {
			return OpenResponse{}, errors.New("文件内容解码失败或超出大小限制")
		}
		name := strings.TrimSpace(req.Name)
		if name == "" {
			name = "未命名文档"
		}
		s.setMemoryContent(name, data, false)
		return OpenResponse{OK: true, Opened: true}, nil

	default:
		return OpenResponse{}, fmt.Errorf("不支持的打开模式: %s", req.Mode)
	}
}

func normalizeSaveBaseName(name, defaultName, targetExt string) string {
	baseName := strings.TrimSpace(name)
	if baseName == "" {
		return defaultName
	}
	extOld := filepath.Ext(baseName)
	if extOld != "" && !strings.EqualFold(extOld, targetExt) {
		baseName = strings.TrimSuffix(baseName, extOld) + targetExt
	} else if extOld == "" {
		baseName += targetExt
	}
	return baseName
}

// SaveDocument unifies save, save-as (.md), and save-html (.html) disk persistence.
func (s *Server) SaveDocument(req SaveRequest) (SaveResponse, error) {
	switch req.Mode {
	case "save", "":
		s.mu.RLock()
		curPath := s.currentFilePath
		isMem := s.isMemoryOnly
		memName := s.memoryFileName
		s.mu.RUnlock()

		ext := strings.ToLower(filepath.Ext(curPath))
		canDirectWrite := !isMem && curPath != "" && (ext == ".md" || ext == ".markdown" || ext == ".txt")
		targetPath := curPath
		if !canDirectWrite {
			baseName := memName
			if baseName == "" && curPath != "" {
				baseName = filepath.Base(curPath)
			}
			chosen, err := dialog.SaveMarkdownFile(normalizeSaveBaseName(baseName, "document.md", ".md"))
			if err != nil {
				return SaveResponse{Saved: false, Error: err.Error()}, nil
			}
			if chosen == "" {
				return SaveResponse{Saved: false}, nil
			}
			targetPath = chosen
		}
		payload, encErr := converter.EncodeForSave(req.Content, req.Encoding, req.EOL)
		if encErr != nil {
			return SaveResponse{}, encErr
		}
		s.beginSelfWrite()
		writeErr := os.WriteFile(targetPath, payload, 0644)
		if writeErr == nil {
			s.setCurrentFile(targetPath, false)
		}
		s.endSelfWrite()
		if writeErr != nil {
			return SaveResponse{}, writeErr
		}
		s.history.Record(targetPath, string(payload))
		return SaveResponse{Saved: true, Path: targetPath}, nil

	case "saveAs":
		chosen, err := dialog.SaveMarkdownFile(normalizeSaveBaseName(req.Filename, "document.md", ".md"))
		if err != nil {
			return SaveResponse{Saved: false, Error: err.Error()}, nil
		}
		if chosen == "" {
			return SaveResponse{Saved: false}, nil
		}
		payload, encErr := converter.EncodeForSave(req.Content, req.Encoding, req.EOL)
		if encErr != nil {
			return SaveResponse{}, encErr
		}
		s.beginSelfWrite()
		writeErr := os.WriteFile(chosen, payload, 0644)
		s.endSelfWrite()
		if writeErr != nil {
			return SaveResponse{}, writeErr
		}
		s.history.Record(chosen, string(payload))
		return SaveResponse{Saved: true, Path: chosen}, nil

	case "saveHtml":
		if req.HTML == "" {
			return SaveResponse{}, errors.New("导出的 HTML 内容不能为空")
		}
		chosen, err := dialog.SaveHTMLFile(normalizeSaveBaseName(req.Filename, "document.html", ".html"))
		if err != nil {
			return SaveResponse{Saved: false, Error: err.Error()}, nil
		}
		if chosen == "" {
			return SaveResponse{Saved: false}, nil
		}
		s.beginSelfWrite()
		writeErr := os.WriteFile(chosen, []byte(req.HTML), 0644)
		s.endSelfWrite()
		if writeErr != nil {
			return SaveResponse{}, writeErr
		}
		return SaveResponse{Saved: true, Path: chosen}, nil

	default:
		return SaveResponse{}, fmt.Errorf("不支持的保存模式: %s", req.Mode)
	}
}
