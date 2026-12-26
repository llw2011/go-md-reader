package server

import (
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"go-md-reader/converter"
)

const tinyPNGBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

func TestGetFileReportsEncodingAndEOL(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "gbk.md")
	raw, err := converter.EncodeForSave("# 标题\r\n\r\n正文\r\n", converter.EncGB18030, "CRLF")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, raw, 0644); err != nil {
		t.Fatal(err)
	}

	srv := newTestServer(t, path)
	doc := srv.GetFile()
	if doc.Encoding != converter.EncGB18030 {
		t.Fatalf("expected gb18030 encoding, got %q", doc.Encoding)
	}
	if doc.EOL != "CRLF" {
		t.Fatalf("expected CRLF eol, got %q", doc.EOL)
	}
	if !strings.Contains(doc.RawContent, "# 标题") {
		t.Fatalf("expected decoded content, got %q", doc.RawContent)
	}
}

func TestSaveDocumentWritesBackOriginalEncoding(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "gbk.md")
	raw, _ := converter.EncodeForSave("旧内容\r\n", converter.EncGB18030, "CRLF")
	if err := os.WriteFile(path, raw, 0644); err != nil {
		t.Fatal(err)
	}

	srv := newTestServer(t, path)
	res, err := srv.SaveDocument(SaveRequest{
		Mode:     "save",
		Content:  "新内容\n第二行\n",
		Encoding: converter.EncGB18030,
		EOL:      "CRLF",
	})
	if err != nil || !res.Saved {
		t.Fatalf("save failed: %+v err=%v", res, err)
	}
	written, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	text, enc := converter.DecodeText(written)
	if enc != converter.EncGB18030 {
		t.Fatalf("expected file to stay gb18030, got %q", enc)
	}
	if text != "新内容\r\n第二行\r\n" {
		t.Fatalf("unexpected decoded text: %q", text)
	}
}

func TestGetFileImageMode(t *testing.T) {
	dir := t.TempDir()
	png, _ := base64.StdEncoding.DecodeString(tinyPNGBase64)
	imgPath := filepath.Join(dir, "shot.png")
	if err := os.WriteFile(imgPath, png, 0644); err != nil {
		t.Fatal(err)
	}
	srv := newTestServer(t, imgPath)
	doc := srv.GetFile()
	if !doc.IsImage {
		t.Fatalf("expected image mode, got %+v", doc)
	}
	if doc.ImageURL != "media/shot.png" {
		t.Fatalf("unexpected image url %q", doc.ImageURL)
	}
	if doc.LoadError != "" {
		t.Fatalf("unexpected load error: %s", doc.LoadError)
	}
}

func TestImportImageDedupeAndValidation(t *testing.T) {
	dir := t.TempDir()
	mdPath := filepath.Join(dir, "doc.md")
	if err := os.WriteFile(mdPath, []byte("# doc"), 0644); err != nil {
		t.Fatal(err)
	}
	srv := newTestServer(t, mdPath)

	res, err := srv.ImportImage(ImportImageRequest{Name: "shot.png", DataBase64: tinyPNGBase64})
	if err != nil {
		t.Fatalf("import failed: %v", err)
	}
	if res.Path != "assets/shot.png" || res.Markdown != "![](assets/shot.png)" {
		t.Fatalf("unexpected import result: %+v", res)
	}
	if _, err := os.Stat(filepath.Join(dir, "assets", "shot.png")); err != nil {
		t.Fatalf("expected stored image: %v", err)
	}

	// Same content under a different name is reused by content hash.
	res2, err := srv.ImportImage(ImportImageRequest{Name: "other.png", DataBase64: tinyPNGBase64})
	if err != nil || res2.Path != "assets/shot.png" {
		t.Fatalf("expected dedupe reuse, got %+v err=%v", res2, err)
	}

	// Different content with the same name gets a numeric suffix.
	otherPNG := append([]byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}, []byte("different")...)
	res3, err := srv.ImportImage(ImportImageRequest{Name: "shot.png", DataBase64: base64.StdEncoding.EncodeToString(otherPNG)})
	if err != nil {
		t.Fatalf("import different failed: %v", err)
	}
	if res3.Path != "assets/shot-2.png" {
		t.Fatalf("expected suffix path, got %q", res3.Path)
	}

	// Missing name falls back to content sniffing.
	res4, err := srv.ImportImage(ImportImageRequest{Name: "", DataBase64: base64.StdEncoding.EncodeToString(otherPNG)})
	if err != nil || !strings.HasSuffix(res4.Path, ".png") {
		t.Fatalf("expected sniffed png, got %+v err=%v", res4, err)
	}

	if _, err := srv.ImportImage(ImportImageRequest{Name: "x.txt", DataBase64: base64.StdEncoding.EncodeToString([]byte("plain text"))}); err == nil {
		t.Fatalf("expected unsupported image format error")
	}
	if _, err := srv.ImportImage(ImportImageRequest{Name: "x.png", DataBase64: "@@@"}); err == nil {
		t.Fatalf("expected invalid base64 error")
	}
}

func TestImportImageRequiresDiskDocument(t *testing.T) {
	srv := newTestServer(t, "")
	if _, err := srv.OpenDocument(OpenRequest{Mode: "content", Name: "draft.md", Content: ""}); err != nil {
		t.Fatal(err)
	}
	if _, err := srv.ImportImage(ImportImageRequest{Name: "shot.png", DataBase64: tinyPNGBase64}); err == nil {
		t.Fatalf("expected error for memory-only document")
	}
}

func TestSearchFilesOptions(t *testing.T) {
	dir := t.TempDir()
	sub := filepath.Join(dir, "sub")
	if err := os.MkdirAll(sub, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "node_modules"), 0755); err != nil {
		t.Fatal(err)
	}
	files := map[string]string{
		filepath.Join(dir, "a.md"):                 "# Alpha\nHello World\nworld peace\n",
		filepath.Join(dir, "b.txt"):                "hello there\nHELLO again\n",
		filepath.Join(sub, "c.md"):                 "nested hello world\n",
		filepath.Join(dir, "node_modules", "x.md"): "hello should be skipped\n",
		filepath.Join(dir, "image.png"):            "hello not text\n",
	}
	for p, content := range files {
		if err := os.WriteFile(p, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	srv := newTestServer(t, filepath.Join(dir, "a.md"))

	// Case-insensitive literal search
	res, err := srv.SearchFiles(SearchFilesRequest{Query: "hello"})
	if err != nil {
		t.Fatalf("search failed: %v", err)
	}
	if len(res.Results) != 4 {
		t.Fatalf("expected 4 hits, got %d: %+v", len(res.Results), res.Results)
	}
	for _, r := range res.Results {
		if strings.Contains(r.Path, "node_modules") || strings.HasSuffix(r.Path, ".png") {
			t.Fatalf("unexpected hit in skipped file: %+v", r)
		}
	}

	// Case-sensitive narrows to lowercase "hello" only
	resCS, err := srv.SearchFiles(SearchFilesRequest{Query: "hello", CaseSensitive: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(resCS.Results) != 2 {
		t.Fatalf("expected 2 case-sensitive hits, got %d", len(resCS.Results))
	}

	// Whole word excludes "hello there"? no — excludes partial words like "shelloworld"
	resWord, err := srv.SearchFiles(SearchFilesRequest{Query: "hello", WholeWord: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(resWord.Results) != 4 {
		t.Fatalf("expected 4 whole-word hits, got %d", len(resWord.Results))
	}

	// Regex search
	resRe, err := srv.SearchFiles(SearchFilesRequest{Query: `w(or|orld)`, Regex: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(resRe.Results) < 2 {
		t.Fatalf("expected regex hits, got %d", len(resRe.Results))
	}

	// Invalid regex returns error
	if _, err := srv.SearchFiles(SearchFilesRequest{Query: "(", Regex: true}); err == nil {
		t.Fatalf("expected invalid regex error")
	}
}

func TestSessionRPCSaveLoadClear(t *testing.T) {
	srv := newTestServer(t, "")
	srv.session = newSessionStore(filepath.Join(t.TempDir(), "session.json"))

	res, err := srv.HandleRPC(t.Context(), "session.load", nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.(SessionLoadResponse).Exists {
		t.Fatalf("expected empty session initially")
	}

	payload := `{"data":{"version":1,"tabs":[{"id":"path:C:\\a.md","path":"C:\\a.md","name":"a.md","isMemory":false,"dirty":false}],"activeTabId":"path:C:\\a.md","editorOpen":true,"editorMode":"split"}}`
	if _, err := srv.HandleRPC(t.Context(), "session.save", json.RawMessage(payload)); err != nil {
		t.Fatalf("session.save failed: %v", err)
	}
	res2, err := srv.HandleRPC(t.Context(), "session.load", nil)
	if err != nil {
		t.Fatal(err)
	}
	loaded := res2.(SessionLoadResponse)
	if !loaded.Exists || !strings.Contains(string(loaded.Data), "a.md") || !strings.Contains(string(loaded.Data), `"editorOpen":true`) {
		t.Fatalf("unexpected session load: %+v data=%s", loaded, string(loaded.Data))
	}

	if _, err := srv.HandleRPC(t.Context(), "session.save", json.RawMessage(`{"data":null}`)); err != nil {
		t.Fatalf("session clear failed: %v", err)
	}
	res3, _ := srv.HandleRPC(t.Context(), "session.load", nil)
	if res3.(SessionLoadResponse).Exists {
		t.Fatalf("expected session cleared")
	}
}
