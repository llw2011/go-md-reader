package server

import (
	"encoding/json"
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
