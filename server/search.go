package server

import (
	"bufio"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"go-md-reader/converter"
)

const (
	searchMaxResults   = 200
	searchMaxFiles     = 800
	searchMaxFileBytes = 2 << 20
	searchMaxDepth     = 3
	searchSnippetRunes = 160
)

var searchTextExts = map[string]bool{
	".md": true, ".markdown": true, ".txt": true, ".json": true, ".yaml": true, ".yml": true,
	".csv": true, ".tsv": true, ".html": true, ".htm": true, ".xml": true, ".css": true,
	".js": true, ".mjs": true, ".ts": true, ".go": true, ".py": true, ".java": true,
	".c": true, ".h": true, ".cpp": true, ".hpp": true, ".cs": true, ".rs": true, ".sh": true,
	".ps1": true, ".bat": true, ".cmd": true, ".sql": true, ".toml": true, ".ini": true,
	".conf": true, ".log": true, ".tex": true,
}

var searchSkipDirs = map[string]bool{
	".git": true, "node_modules": true, "vendor": true, ".idea": true, ".vscode": true,
	"dist": true, "build": true, "__pycache__": true,
}

func buildSearchRegexp(query string, useRegex, caseSensitive, wholeWord bool) (*regexp.Regexp, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return nil, errors.New("搜索内容为空")
	}
	pattern := q
	if !useRegex {
		pattern = regexp.QuoteMeta(q)
	}
	if wholeWord {
		pattern = `\b(?:` + pattern + `)\b`
	}
	prefix := ""
	if !caseSensitive {
		prefix = "(?i)"
	}
	re, err := regexp.Compile(prefix + pattern)
	if err != nil {
		return nil, errors.New("正则表达式无效")
	}
	return re, nil
}

// SearchFiles scans sibling text documents (bounded depth/count/size) for lines matching query.
func (s *Server) SearchFiles(req SearchFilesRequest) (SearchFilesResponse, error) {
	s.mu.RLock()
	baseDir := s.currentDir
	s.mu.RUnlock()

	resp := SearchFilesResponse{OK: true, Results: []SearchFileMatch{}}
	if baseDir == "" {
		return resp, nil
	}
	re, err := buildSearchRegexp(req.Query, req.Regex, req.CaseSensitive, req.WholeWord)
	if err != nil {
		return SearchFilesResponse{}, err
	}

	rootClean := filepath.Clean(baseDir)
	_ = filepath.WalkDir(rootClean, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if len(resp.Results) >= searchMaxResults || resp.FilesScanned >= searchMaxFiles {
			resp.Truncated = true
			return filepath.SkipAll
		}
		if d.IsDir() {
			if path == rootClean {
				return nil
			}
			name := d.Name()
			if strings.HasPrefix(name, ".") || searchSkipDirs[name] {
				return filepath.SkipDir
			}
			rel, relErr := filepath.Rel(rootClean, path)
			if relErr == nil && strings.Count(rel, string(filepath.Separator))+1 > searchMaxDepth {
				return filepath.SkipDir
			}
			return nil
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") || !searchTextExts[strings.ToLower(filepath.Ext(name))] {
			return nil
		}
		info, infoErr := d.Info()
		if infoErr != nil || info.Size() <= 0 || info.Size() > searchMaxFileBytes {
			return nil
		}
		resp.FilesScanned++
		data, readErr := os.ReadFile(path)
		if readErr != nil {
			return nil
		}
		text, _ := converter.DecodeText(data)
		scanner := bufio.NewScanner(strings.NewReader(text))
		scanner.Buffer(make([]byte, 0, 64*1024), 1<<20)
		lineNo := 0
		for scanner.Scan() {
			lineNo++
			line := scanner.Text()
			loc := re.FindStringIndex(line)
			if loc == nil {
				continue
			}
			col := utf8.RuneCountInString(line[:loc[0]]) + 1
			snippet := strings.TrimSpace(line)
			if runes := []rune(snippet); len(runes) > searchSnippetRunes {
				snippet = string(runes[:searchSnippetRunes]) + "…"
			}
			rel, _ := filepath.Rel(rootClean, path)
			resp.Results = append(resp.Results, SearchFileMatch{
				File: rel,
				Path: path,
				Line: lineNo,
				Col:  col,
				Text: snippet,
			})
			if len(resp.Results) >= searchMaxResults {
				resp.Truncated = true
				return filepath.SkipAll
			}
		}
		return nil
	})
	return resp, nil
}
