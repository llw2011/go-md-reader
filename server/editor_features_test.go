package server

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
)

func TestDraftRPCSaveLoadClearAndValidation(t *testing.T) {
	srv := newTestServer(t, "")
	srv.drafts = newDraftStore(t.TempDir())

	key := `C:\docs\notes.md`

	// Save then load returns the exact content and metadata.
	_, err := srv.HandleRPC(t.Context(), "draft.save", json.RawMessage(`{"key":"C:\\docs\\notes.md","name":"notes.md","content":"# draft v1"}`))
	if err != nil {
		t.Fatalf("draft.save failed: %v", err)
	}
	res, err := srv.HandleRPC(t.Context(), "draft.load", json.RawMessage(`{"key":"C:\\docs\\notes.md"}`))
	if err != nil {
		t.Fatalf("draft.load failed: %v", err)
	}
	loaded := res.(DraftLoadResponse)
	if !loaded.Exists || loaded.Content != "# draft v1" || loaded.Name != "notes.md" || loaded.UpdatedAt == "" {
		t.Fatalf("unexpected draft load: %+v", loaded)
	}

	// Unknown key reports Exists=false rather than an error.
	resMissing, err := srv.HandleRPC(t.Context(), "draft.load", json.RawMessage(`{"key":"C:\\docs\\other.md"}`))
	if err != nil {
		t.Fatalf("draft.load missing failed: %v", err)
	}
	if resMissing.(DraftLoadResponse).Exists {
		t.Fatalf("expected Exists=false for missing draft")
	}

	// Saving empty content clears the draft.
	if _, err := srv.HandleRPC(t.Context(), "draft.save", json.RawMessage(`{"key":"C:\\docs\\notes.md","content":""}`)); err != nil {
		t.Fatalf("draft.save empty failed: %v", err)
	}
	resAfterEmpty, _ := srv.HandleRPC(t.Context(), "draft.load", json.RawMessage(`{"key":"C:\\docs\\notes.md"}`))
	if resAfterEmpty.(DraftLoadResponse).Exists {
		t.Fatalf("expected empty save to clear draft")
	}

	// Clear removes an existing draft.
	if _, err := srv.HandleRPC(t.Context(), "draft.save", json.RawMessage(`{"key":"`+strings.ReplaceAll(key, `\`, `\\`)+`","content":"again"}`)); err != nil {
		t.Fatalf("draft.save again failed: %v", err)
	}
	if _, err := srv.HandleRPC(t.Context(), "draft.clear", json.RawMessage(`{"key":"C:\\docs\\notes.md"}`)); err != nil {
		t.Fatalf("draft.clear failed: %v", err)
	}
	resCleared, _ := srv.HandleRPC(t.Context(), "draft.load", json.RawMessage(`{"key":"C:\\docs\\notes.md"}`))
	if resCleared.(DraftLoadResponse).Exists {
		t.Fatalf("expected draft cleared")
	}

	// Empty key is rejected.
	if _, err := srv.HandleRPC(t.Context(), "draft.save", json.RawMessage(`{"key":"","content":"x"}`)); err == nil {
		t.Fatalf("expected error for empty draft key")
	}
}

func TestDraftKeysAreIsolatedByContentHash(t *testing.T) {
	store := newDraftStore(t.TempDir())
	if err := store.Save("key-a", "a.md", "AAA"); err != nil {
		t.Fatal(err)
	}
	if err := store.Save("key-b", "b.md", "BBB"); err != nil {
		t.Fatal(err)
	}
	recA, err := store.Load("key-a")
	if err != nil || recA == nil || recA.Content != "AAA" {
		t.Fatalf("draft A mismatch: %+v err=%v", recA, err)
	}
	recB, err := store.Load("key-b")
	if err != nil || recB == nil || recB.Content != "BBB" {
		t.Fatalf("draft B mismatch: %+v err=%v", recB, err)
	}
}

func TestHTMLToMarkdownRPC(t *testing.T) {
	srv := newTestServer(t, "")
	raw, _ := json.Marshal(HTMLToMarkdownRequest{HTML: `<h1>Title</h1><p>Hello <strong>world</strong> <a href="https://example.com">link</a></p>`})
	res, err := srv.HandleRPC(t.Context(), "doc.htmlToMarkdown", raw)
	if err != nil {
		t.Fatalf("doc.htmlToMarkdown failed: %v", err)
	}
	out := res.(HTMLToMarkdownResponse)
	if !out.OK || !strings.Contains(out.Markdown, "# Title") || !strings.Contains(out.Markdown, "**world**") || !strings.Contains(out.Markdown, "https://example.com") {
		t.Fatalf("unexpected markdown output: %q", out.Markdown)
	}
}

func TestOpenContentModeAllowsBlankDocument(t *testing.T) {
	srv := newTestServer(t, "")
	res, err := srv.OpenDocument(OpenRequest{Mode: "content", Name: "未命名草稿.md", Content: ""})
	if err != nil {
		t.Fatalf("blank document open failed: %v", err)
	}
	if !res.OK || !res.Opened {
		t.Fatalf("expected blank document to open, got %+v", res)
	}
	doc := srv.GetFile()
	if !doc.HasFile || !doc.IsMemory || doc.Filename != "未命名草稿.md" {
		t.Fatalf("unexpected blank document state: %+v", doc)
	}
}

func TestScrollPositionsSanitizedAndPrefsCloned(t *testing.T) {
	st := newUIPrefsStore(filepath.Join(t.TempDir(), "ui_prefs.json"))

	small := map[string]int{
		"  ":                     5,
		strings.Repeat("x", 600): 10,
		"neg.md":                 -7,
		"ok.md":                  42,
	}
	prefs := st.applyPatch(prefsPatch{ScrollPositions: &small})
	if len(prefs.ScrollPositions) != 2 {
		t.Fatalf("expected blank/overlong keys dropped, got %+v", prefs.ScrollPositions)
	}
	if prefs.ScrollPositions["neg.md"] != 0 {
		t.Fatalf("expected negative scroll clamped to 0, got %d", prefs.ScrollPositions["neg.md"])
	}
	if prefs.ScrollPositions["ok.md"] != 42 {
		t.Fatalf("expected ok.md preserved, got %+v", prefs.ScrollPositions)
	}

	big := map[string]int{}
	for i := 0; i < 400; i++ {
		big[fmt.Sprintf("file-%d.md", i)] = i
	}
	prefsBig := st.applyPatch(prefsPatch{ScrollPositions: &big})
	if len(prefsBig.ScrollPositions) != maxScrollPositionEntries {
		t.Fatalf("expected map bounded to %d entries, got %d", maxScrollPositionEntries, len(prefsBig.ScrollPositions))
	}

	// Mutating the returned copy must not leak into the store.
	prefsBig.ScrollPositions["mutated.md"] = 99
	if _, ok := st.get().ScrollPositions["mutated.md"]; ok {
		t.Fatalf("applyPatch returned a shared map")
	}
}

func TestFileExceedsReadLimit(t *testing.T) {
	if fileExceedsReadLimit(maxReadableFileBytes) {
		t.Fatalf("exact limit should be allowed")
	}
	if !fileExceedsReadLimit(maxReadableFileBytes + 1) {
		t.Fatalf("size above limit should be rejected")
	}
}

func TestEditorSplitPrefsValidationAndPersistence(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "ui_prefs.json")
	st := newUIPrefsStore(path)

	if st.get().EditorSplit != 50 {
		t.Fatalf("expected default editorSplit 50, got %d", st.get().EditorSplit)
	}
	apply := func(v int) UIPrefs {
		return st.applyPatch(prefsPatch{EditorSplit: &v})
	}
	if got := apply(64).EditorSplit; got != 64 {
		t.Fatalf("expected editorSplit 64, got %d", got)
	}
	if got := apply(10).EditorSplit; got != 64 {
		t.Fatalf("out-of-range editorSplit must be ignored, got %d", got)
	}
	if got := apply(90).EditorSplit; got != 64 {
		t.Fatalf("out-of-range editorSplit must be ignored, got %d", got)
	}

	reloaded := newUIPrefsStore(path)
	if reloaded.get().EditorSplit != 64 {
		t.Fatalf("expected persisted editorSplit 64, got %d", reloaded.get().EditorSplit)
	}
}
