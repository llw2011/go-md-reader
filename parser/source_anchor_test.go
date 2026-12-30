package parser

import (
	"regexp"
	"strconv"
	"strings"
	"testing"
)

func TestParseEmitsBlockSourceLineAnchors(t *testing.T) {
	src := strings.Join([]string{
		"---",
		"title: sample",
		"---",
		"# Intro",
		"",
		"First paragraph line one",
		"line two of paragraph.",
		"",
		"- item alpha",
		"- item beta",
		"",
		"```bash",
		"# not a heading inside code",
		"echo hi",
		"```",
		"",
		"> quoted paragraph",
		"",
		"| Col A | Col B |",
		"| --- | --- |",
		"| 1 | 2 |",
	}, "\n")

	res, err := NewMarkdownParser().Parse([]byte(src))
	if err != nil {
		t.Fatal(err)
	}

	// Extract (tag, data-sl) pairs for anchored block tags.
	re := regexp.MustCompile(`<(h1|p|li|hr|blockquote|table)\b[^>]*\bdata-sl="(\d+)"`)
	matches := re.FindAllStringSubmatch(res.HTML, -1)
	got := map[string][]int{}
	for _, m := range matches {
		ln, _ := strconv.Atoi(m[2])
		got[m[1]] = append(got[m[1]], ln)
	}

	wantH1 := []int{3}
	if !equalInts(got["h1"], wantH1) {
		t.Fatalf("h1 lines = %v, want %v (HTML: %s)", got["h1"], wantH1, res.HTML)
	}
	// Expect paragraphs on lines 5 and 16 (blockquote paragraph).
	if !equalInts(got["p"], []int{5, 16}) {
		t.Fatalf("p lines = %v, want [5 16]", got["p"])
	}
	if !equalInts(got["li"], []int{8, 9}) {
		t.Fatalf("li lines = %v, want [8 9]", got["li"])
	}
	if !equalInts(got["table"], []int{18}) {
		t.Fatalf("table lines = %v, want [18]", got["table"])
	}

	// Raw HTML supplied by the author cannot forge non-numeric or attribute-injection values.
	forged, err := NewMarkdownParser().Parse([]byte(`<p data-sl="1 onmouseover=alert(1)">hi</p>`))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(forged.HTML, "onmouseover") || strings.Contains(forged.HTML, "data-sl=\"1 ") {
		t.Fatalf("malformed data-sl survived sanitization: %s", forged.HTML)
	}
}

func equalInts(a, b []int) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
