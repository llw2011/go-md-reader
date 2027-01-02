package server

import (
	"strings"
	"testing"
)

func TestDiffLinesAddDelSameAndLineNumbers(t *testing.T) {
	oldText := "a\nb\nc\nd"
	newText := "a\nB\nc\nx\nd"
	lines := DiffLines(oldText, newText)
	var kinds []string
	for _, l := range lines {
		kinds = append(kinds, l.Type+":"+l.Text)
	}
	got := strings.Join(kinds, "|")
	want := "same:a|del:b|add:B|same:c|add:x|same:d"
	if got != want {
		t.Fatalf("diff mismatch:\n got %s\nwant %s", got, want)
	}
	// Verify last line d has correct 1-based coordinates on both sides.
	last := lines[len(lines)-1]
	if last.OldLine != 4 || last.NewLine != 5 {
		t.Fatalf("unexpected line numbers on last line: %+v", last)
	}
}

func TestDiffLinesFallbackPreservesAllContent(t *testing.T) {
	var a, b []string
	for i := 0; i < 100; i++ {
		a = append(a, "old line "+strings.Repeat("x", i%3)+" "+itoa(i))
	}
	for i := 0; i < 110; i++ {
		b = append(b, "new line "+itoa(i*7))
	}
	lines := DiffLines(strings.Join(a, "\n"), strings.Join(b, "\n"))
	added, removed := 0, 0
	for _, l := range lines {
		if l.Type == "add" {
			added++
		} else if l.Type == "del" {
			removed++
		}
	}
	if added != 110 || removed != 100 {
		t.Fatalf("expected 110 added / 100 removed, got %d / %d", added, removed)
	}
}

func TestHistoryUpdateMetaAndDiffRPCLogic(t *testing.T) {
	dir := t.TempDir()
	store := newHistoryStore(dir)
	doc := "C:/demo/a.md"
	store.Record(doc, "第一行\n旧行\n结尾")
	store.Record(doc, "第一行\n新行\n结尾")
	items := store.List(doc)
	if len(items) != 2 {
		t.Fatalf("expected 2 snapshots, got %d", len(items))
	}

	note := "  发布前版本\r\n第二行  "
	hidden := true
	upd, err := store.UpdateMeta(doc, items[0].ID, &note, &hidden)
	if err != nil {
		t.Fatal(err)
	}
	if upd.Note != "发布前版本 第二行" || !upd.Hidden {
		t.Fatalf("unexpected meta: %+v", upd)
	}
	// Persistence across store instance reload.
	reloaded := newHistoryStore(dir)
	got, err := reloaded.UpdateMeta(doc, items[1].ID, nil, &hidden) // toggle false next
	if err != nil {
		t.Fatal(err)
	}
	_ = got
	listAfter := reloaded.List(doc)
	if listAfter[0].Note != "发布前版本 第二行" || !listAfter[0].Hidden {
		t.Fatalf("meta not persisted: %+v", listAfter[0])
	}

	srv := &Server{history: reloaded}
	cur := "第一行\n新行\n新增结尾"
	res, err := srv.GetHistoryDiff(HistoryDiffRequest{Path: doc, ID: items[1].ID, CurrentContent: &cur})
	if err != nil || !res.OK || res.Added != 2 || res.Removed != 2 {
		t.Fatalf("unexpected diff vs current: %+v err=%v", res, err)
	}
	resPrev, err := srv.GetHistoryDiff(HistoryDiffRequest{Path: doc, ID: items[0].ID, Target: "prev"})
	if err != nil || !resPrev.OK || resPrev.Added != 1 || resPrev.Removed != 1 {
		t.Fatalf("unexpected prev diff: %+v err=%v", resPrev, err)
	}
	// Oldest snapshot has no previous snapshot.
	resOld, err := srv.GetHistoryDiff(HistoryDiffRequest{Path: doc, ID: items[1].ID, Target: "prev"})
	if err != nil || resOld.Error == "" {
		t.Fatalf("expected friendly error for oldest snapshot, got %+v", resOld)
	}
}
