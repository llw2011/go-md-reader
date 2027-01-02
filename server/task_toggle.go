package server

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"go-md-reader/converter"
	"go-md-reader/parser"
)

var taskCheckboxLineRe = regexp.MustCompile(`^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]`)

type TaskToggleRequest struct {
	Path    string  `json:"path"`
	Line    int     `json:"line"`
	Checked bool    `json:"checked"`
	Content *string `json:"content,omitempty"`
}

type TaskToggleResponse struct {
	OK        bool             `json:"ok"`
	Content   string           `json:"content"`
	HTML      string           `json:"html"`
	TOC       []parser.TOCItem `json:"toc"`
	WordCount int              `json:"wordCount"`
	Encoding  string           `json:"encoding"`
	EOL       string           `json:"eol"`
	Error     string           `json:"error,omitempty"`
}

// toggleTaskCheckboxLine flips [ ]/[x] on the 0-based target line and returns LF-normalized text.
func toggleTaskCheckboxLine(text string, line int, checked bool) (string, bool) {
	if line < 0 {
		return text, false
	}
	lf := strings.ReplaceAll(text, "\r\n", "\n")
	lf = strings.ReplaceAll(lf, "\r", "\n")
	lines := strings.Split(lf, "\n")
	if line >= len(lines) {
		return lf, false
	}
	m := taskCheckboxLineRe.FindStringSubmatchIndex(lines[line])
	if m == nil {
		return lf, false
	}
	mark := " "
	if checked {
		mark = "x"
	}
	// Group 2 is the bracket character inside [ ].
	start, end := m[4], m[5]
	lines[line] = lines[line][:start] + mark + lines[line][end:]
	return strings.Join(lines, "\n"), true
}

// ToggleTaskItem flips a GFM task checkbox on disk, preserving encoding and line endings.
// When req.Content is non-nil (unsaved editor draft), that buffer is used so line numbers and
// pending edits stay consistent with the rendered preview.
func (s *Server) ToggleTaskItem(req TaskToggleRequest) (TaskToggleResponse, error) {
	path := strings.TrimSpace(req.Path)
	if path == "" {
		return TaskToggleResponse{}, errors.New("文件路径不能为空")
	}
	ext := strings.ToLower(filepath.Ext(path))
	if ext != ".md" && ext != ".markdown" && ext != ".txt" {
		return TaskToggleResponse{Error: "仅支持直接写回 Markdown / 文本文件"}, nil
	}
	diskBytes, err := os.ReadFile(path)
	if err != nil {
		return TaskToggleResponse{Error: "读取文件失败: " + err.Error()}, nil
	}
	if fileExceedsReadLimit(int64(len(diskBytes))) {
		return TaskToggleResponse{Error: "文件过大，无法写回"}, nil
	}
	decoded, enc := converter.DecodeText(diskBytes)
	eol := converter.DetectEOL(decoded)

	baseText := decoded
	if req.Content != nil {
		baseText = *req.Content
	}
	newText, ok := toggleTaskCheckboxLine(baseText, req.Line, req.Checked)
	if !ok {
		return TaskToggleResponse{Error: "未能在对应源码行找到任务标记 [ ] / [x]"}, nil
	}
	payload, encErr := converter.EncodeForSave(newText, enc, eol)
	if encErr != nil {
		return TaskToggleResponse{Error: encErr.Error()}, nil
	}
	// Avoid pointless write when state is already identical to the on-disk bytes.
	if string(payload) != string(diskBytes) {
		s.beginSelfWrite()
		writeErr := os.WriteFile(path, payload, 0644)
		if writeErr == nil {
			// Sync cached mtime/size so the file watcher does not treat our own write as an external reload.
			s.setCurrentFile(path, false)
		}
		s.endSelfWrite()
		if writeErr != nil {
			return TaskToggleResponse{Error: "写入文件失败: " + writeErr.Error()}, nil
		}
		s.history.Record(path, string(payload))
	}

	// Re-parse using the same text that GetFile would produce (UTF-8 LF-normalized raw content).
	parseRes, parseErr := s.parser.Parse([]byte(newText))
	if parseErr != nil {
		return TaskToggleResponse{Error: "刷新预览失败: " + parseErr.Error()}, nil
	}
	return TaskToggleResponse{
		OK:        true,
		Content:   newText,
		HTML:      parseRes.HTML,
		TOC:       parseRes.TOC,
		WordCount: parseRes.WordCount,
		Encoding:  enc,
		EOL:       eol,
	}, nil
}
