package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const maxImportImageBytes = 20 << 20

var imageImportExts = map[string]bool{
	".png": true, ".jpg": true, ".jpeg": true, ".gif": true, ".webp": true,
	".bmp": true, ".svg": true, ".avif": true,
}

func detectImageExt(data []byte) string {
	head := data
	if len(head) > 512 {
		head = head[:512]
	}
	switch {
	case len(data) >= 8 && bytes.HasPrefix(data, []byte{0x89, 'P', 'N', 'G'}):
		return ".png"
	case len(data) >= 3 && data[0] == 0xFF && data[1] == 0xD8:
		return ".jpg"
	case len(data) >= 6 && (bytes.HasPrefix(data, []byte("GIF87a")) || bytes.HasPrefix(data, []byte("GIF89a"))):
		return ".gif"
	case len(data) >= 12 && bytes.HasPrefix(data, []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")):
		return ".webp"
	case len(data) >= 2 && data[0] == 'B' && data[1] == 'M':
		return ".bmp"
	case bytes.Contains(bytes.ToLower(head), []byte("<svg")):
		return ".svg"
	default:
		return ""
	}
}

func sanitizeImageBaseName(name string) string {
	base := strings.TrimSuffix(filepath.Base(name), filepath.Ext(name))
	var b strings.Builder
	for _, r := range base {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9'):
			b.WriteRune(r)
		case r == '-' || r == '_':
			b.WriteRune(r)
		case r == ' ' || r == '.':
			b.WriteByte('-')
		case r > 0x7f:
			b.WriteRune(r)
		}
	}
	out := strings.Trim(b.String(), "-")
	if out == "" {
		out = "image"
	}
	if runes := []rune(out); len(runes) > 60 {
		out = string(runes[:60])
	}
	return out
}

// ImportImage stores a pasted/dropped image under <docDir>/assets (deduplicated by content)
// and returns its relative Markdown path and snippet.
func (s *Server) ImportImage(req ImportImageRequest) (ImportImageResponse, error) {
	s.mu.RLock()
	dir := s.currentDir
	isMem := s.isMemoryOnly
	s.mu.RUnlock()
	if isMem || dir == "" {
		return ImportImageResponse{}, errors.New("请先将文档保存到磁盘，再插入图片")
	}
	raw := strings.TrimSpace(req.DataBase64)
	if raw == "" {
		return ImportImageResponse{}, errors.New("图片内容为空")
	}
	data, err := base64.StdEncoding.DecodeString(raw)
	if err != nil || len(data) == 0 {
		return ImportImageResponse{}, errors.New("图片数据解码失败")
	}
	if len(data) > maxImportImageBytes {
		return ImportImageResponse{}, errors.New("图片超过 20 MB 上限")
	}

	ext := strings.ToLower(filepath.Ext(req.Name))
	if !imageImportExts[ext] {
		ext = detectImageExt(data)
	}
	if ext == "" {
		return ImportImageResponse{}, errors.New("不支持的图片格式")
	}

	assetsDir := filepath.Join(dir, "assets")
	if err := os.MkdirAll(assetsDir, 0755); err != nil {
		return ImportImageResponse{}, fmt.Errorf("创建图片目录失败: %w", err)
	}

	base := sanitizeImageBaseName(req.Name)
	sum := sha256.Sum256(data)
	want := sum[:]

	// Reuse any existing asset with identical content, regardless of file name.
	if entries, readErr := os.ReadDir(assetsDir); readErr == nil {
		for i, entry := range entries {
			if i >= 500 {
				break
			}
			if entry.IsDir() {
				continue
			}
			existing, err := os.ReadFile(filepath.Join(assetsDir, entry.Name()))
			if err != nil {
				continue
			}
			esum := sha256.Sum256(existing)
			if bytes.Equal(esum[:], want) {
				rel := "assets/" + entry.Name()
				return ImportImageResponse{OK: true, Path: rel, Markdown: "![](" + rel + ")"}, nil
			}
		}
	}

	for i := 1; i <= 100; i++ {
		name := base + ext
		if i > 1 {
			name = fmt.Sprintf("%s-%d%s", base, i, ext)
		}
		target := filepath.Join(assetsDir, name)
		if _, statErr := os.Stat(target); statErr == nil {
			continue
		}
		if writeErr := os.WriteFile(target, data, 0644); writeErr != nil {
			return ImportImageResponse{}, fmt.Errorf("写入图片失败: %w", writeErr)
		}
		rel := "assets/" + name
		return ImportImageResponse{OK: true, Path: rel, Markdown: "![](" + rel + ")"}, nil
	}
	return ImportImageResponse{}, errors.New("同名图片过多，无法保存")
}
