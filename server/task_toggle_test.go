package server

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"go-md-reader/converter"
)

func TestToggleTaskCheckboxLineVariants(t *testing.T) {
	src := "- [ ] a\r\n  * [x] b\r\n3) [X] c\r\nnot a task\r\n+ [ ] d"
	got, ok := toggleTaskCheckboxLine(src, 0, true)
	if !ok || !strings.HasPrefix(got, "- [x] a\n") {
		t.Fatalf("line0 failed: %q ok=%v", got, ok)
	}
	got, ok = toggleTaskCheckboxLine(src, 1, false)
	if !ok || !strings.Contains(got, "  * [ ] b") {
		t.Fatalf("line1 failed: %q ok=%v", got, ok)
	}
	got, ok = toggleTaskCheckboxLine(src, 2, false)
	if !ok || !strings.Contains(got, "3) [ ] c") {
		t.Fatalf("line2 failed: %q ok=%v", got, ok)
	}
	got, ok = toggleTaskCheckboxLine(src, 4, true)
	if !ok || !strings.HasSuffix(got, "+ [x] d") {
		t.Fatalf("line4 failed: %q ok=%v", got, ok)
	}
	if _, ok := toggleTaskCheckboxLine(src, 3, true); ok {
		t.Fatal("expected non-task line to be rejected")
	}
	if _, ok := toggleTaskCheckboxLine(src, 99, true); ok {
		t.Fatal("expected out-of-range line to be rejected")
	}
}

func TestToggleTaskItemPreservesCRLFAndDraftBuffer(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "todo.md")
	raw := "- [ ] 一\r\n- [x] 二\r\n正文\r\n"
	if err := os.WriteFile(p, converterMustEncode(t, raw, "utf-8", "CRLF"), 0644); err != nil {
		t.Fatal(err)
	}
	srv := newTestServer(t, p)

	res, err := srv.ToggleTaskItem(TaskToggleRequest{Path: p, Line: 0, Checked: true})
	if err != nil || !res.OK {
		t.Fatalf("toggle failed: %+v %v", res, err)
	}
	disk, _ := os.ReadFile(p)
	if !strings.Contains(string(disk), "- [x] 一\r\n- [x] 二\r\n") {
		t.Fatalf("expected CRLF preserved on disk, got %q", string(disk))
	}
	if !strings.Contains(res.HTML, `checked=""`) && !strings.Contains(res.HTML, "checked") {
		t.Fatalf("expected checked html, got %s", res.HTML)
	}

	// Draft with an extra leading line: line 2 points to the second checkbox in the draft.
	draft := "# 新标题\n" + "- [ ] 一\n- [x] 二\n正文\n"
	res2, err := srv.ToggleTaskItem(TaskToggleRequest{Path: p, Line: 2, Checked: false, Content: &draft})
	if err != nil || !res2.OK {
		t.Fatalf("draft toggle failed: %+v %v", res2, err)
	}
	disk2, _ := os.ReadFile(p)
	if !strings.Contains(string(disk2), "# 新标题\r\n- [ ] 一\r\n- [ ] 二") {
		t.Fatalf("expected draft content saved with CRLF, got %q", string(disk2))
	}
}

func converterMustEncode(t *testing.T, text, enc, eol string) []byte {
	t.Helper()
	b, err := converter.EncodeForSave(text, enc, eol)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
