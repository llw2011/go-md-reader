package server

import (
	"os"
	"path/filepath"
	"testing"
)

func TestWorkspaceTreeSortingScopeAndSkips(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "sub"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "node_modules"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, ".hidden"), 0755); err != nil {
		t.Fatal(err)
	}
	files := map[string]string{
		filepath.Join(root, "b.md"):        "b",
		filepath.Join(root, "a.txt"):       "a",
		filepath.Join(root, "photo.png"):   "png",
		filepath.Join(root, "binary.exe"):  "exe",
		filepath.Join(root, ".env"):        "secret",
		filepath.Join(root, "sub", "c.md"): "c",
	}
	for p, content := range files {
		if err := os.WriteFile(p, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}

	srv := newTestServer(t, filepath.Join(root, "b.md"))
	res, err := srv.SetWorkspacePath(WorkspaceSetRequest{Path: root})
	if err != nil || !res.OK {
		t.Fatalf("set workspace failed: %+v %v", res, err)
	}
	if len(res.Entries) != 4 {
		t.Fatalf("expected 4 entries (sub + 3 files), got %+v", res.Entries)
	}
	if !res.Entries[0].IsDir || res.Entries[0].Name != "sub" {
		t.Fatalf("expected directory first, got %+v", res.Entries[0])
	}
	if res.Entries[1].Name != "a.txt" {
		t.Fatalf("expected alphabetical file order, got %+v", res.Entries[1])
	}

	subRes, err := srv.GetWorkspaceTree(WorkspaceTreeRequest{Dir: filepath.Join(root, "sub")})
	if err != nil || len(subRes.Entries) != 1 || subRes.Entries[0].Name != "c.md" {
		t.Fatalf("unexpected sub tree: %+v %v", subRes, err)
	}
	if subRes.Parent != root {
		t.Fatalf("expected parent %q, got %q", root, subRes.Parent)
	}

	outside := t.TempDir()
	if _, err := srv.GetWorkspaceTree(WorkspaceTreeRequest{Dir: outside}); err == nil {
		t.Fatalf("expected scope error outside workspace")
	}
}

func TestHistoryStoreRecordDedupeTrimAndGet(t *testing.T) {
	h := newHistoryStore(t.TempDir())
	doc := filepath.Join(t.TempDir(), "note.md")
	h.Record(doc, "")
	h.Record(doc, "   ")
	if len(h.List(doc)) != 0 {
		t.Fatalf("expected empty content ignored")
	}

	h.Record(doc, "# v1\nhello")
	h.Record(doc, "# v1\nhello")
	if got := h.List(doc); len(got) != 1 {
		t.Fatalf("expected dedupe of identical consecutive snapshot, got %d", len(got))
	}
	h.Record(doc, "# v2\nworld")
	items := h.List(doc)
	if len(items) != 2 {
		t.Fatalf("expected 2 snapshots, got %d", len(items))
	}
	content, err := h.Get(doc, items[1].ID)
	if err != nil || content != "# v1\nhello" {
		t.Fatalf("expected v1 content, got %q err=%v", content, err)
	}
	if _, err := h.Get(doc, "../escape"); err == nil {
		t.Fatalf("expected invalid id rejected")
	}

	for i := 0; i < maxHistorySnapshots+5; i++ {
		h.Record(doc, "version "+itoa(i))
	}
	if got := h.List(doc); len(got) != maxHistorySnapshots {
		t.Fatalf("expected capped snapshots %d, got %d", maxHistorySnapshots, len(got))
	}
}

func TestPrefsNewEditorAndWorkspaceFields(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ui_prefs.json")
	st := newUIPrefsStore(path)
	if !st.get().EditorWrap || st.get().EditorTabSize != 4 || st.get().EditorSplitDir != "horizontal" {
		t.Fatalf("unexpected defaults: %+v", st.get())
	}

	wrap := false
	tab := 2
	dir := "vertical"
	ln := true
	tw := true
	st.applyPatch(prefsPatch{
		EditorWrap: &wrap, EditorTabSize: &tab, EditorSplitDir: &dir,
		CodeLineNumbers: &ln, TypewriterMode: &tw,
	})
	got := st.get()
	if got.EditorWrap || got.EditorTabSize != 2 || got.EditorSplitDir != "vertical" || !got.CodeLineNumbers || !got.TypewriterMode {
		t.Fatalf("patch not applied: %+v", got)
	}

	reloaded := newUIPrefsStore(path)
	rg := reloaded.get()
	if rg.EditorWrap || rg.EditorTabSize != 2 || rg.EditorSplitDir != "vertical" || !rg.CodeLineNumbers || !rg.TypewriterMode {
		t.Fatalf("persisted values lost: %+v", rg)
	}

}

func TestTabTitleModePrefsNormalizeAndPersist(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ui_prefs.json")
	st := newUIPrefsStore(path)
	if st.get().TabTitleMode != "filename" {
		t.Fatalf("expected default filename mode, got %q", st.get().TabTitleMode)
	}
	heading := "heading"
	st.applyPatch(prefsPatch{TabTitleMode: &heading})
	if got := newUIPrefsStore(path).get().TabTitleMode; got != "heading" {
		t.Fatalf("expected persisted heading mode, got %q", got)
	}
	bogus := "bogus"
	st.applyPatch(prefsPatch{TabTitleMode: &bogus})
	if st.get().TabTitleMode != "filename" {
		t.Fatalf("expected invalid mode normalized to filename, got %q", st.get().TabTitleMode)
	}
}
