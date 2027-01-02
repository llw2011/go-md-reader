package server

import (
	"errors"
	"os"
	"strings"

	"go-md-reader/converter"
)

type HistoryDiffRequest struct {
	Path           string  `json:"path,omitempty"`
	ID             string  `json:"id"`
	Target         string  `json:"target,omitempty"` // "current" (default) or "prev"
	CurrentContent *string `json:"currentContent,omitempty"`
}

type DiffLine struct {
	Type    string `json:"type"` // "same" | "add" | "del"
	Text    string `json:"text"`
	OldLine int    `json:"oldLine"`
	NewLine int    `json:"newLine"`
}

type HistoryDiffResponse struct {
	OK       bool       `json:"ok"`
	Lines    []DiffLine `json:"lines"`
	Added    int        `json:"added"`
	Removed  int        `json:"removed"`
	OldLabel string     `json:"oldLabel"`
	NewLabel string     `json:"newLabel"`
	Error    string     `json:"error,omitempty"`
}

type HistoryUpdateMetaRequest struct {
	Path   string  `json:"path,omitempty"`
	ID     string  `json:"id"`
	Note   *string `json:"note,omitempty"`
	Hidden *bool   `json:"hidden,omitempty"`
}

type HistoryUpdateMetaResponse struct {
	OK   bool             `json:"ok"`
	Item *historyMetaItem `json:"item,omitempty"`
}

const maxDiffEditDistance = 2000

type diffStep struct {
	tag byte // '=', '-', '+'
	s   string
}

func splitLinesLF(s string) []string {
	if s == "" {
		return nil
	}
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	return strings.Split(s, "\n")
}

// DiffLines computes a line-level diff with 1-based source line numbers.
func DiffLines(oldText, newText string) []DiffLine {
	a := splitLinesLF(oldText)
	b := splitLinesLF(newText)
	p := 0
	for p < len(a) && p < len(b) && a[p] == b[p] {
		p++
	}
	suf := 0
	for suf < len(a)-p && suf < len(b)-p && a[len(a)-1-suf] == b[len(b)-1-suf] {
		suf++
	}

	out := make([]DiffLine, 0, max(len(a), len(b)))
	oi, ni := 1, 1
	for i := 0; i < p; i++ {
		out = append(out, DiffLine{Type: "same", Text: a[i], OldLine: oi, NewLine: ni})
		oi++
		ni++
	}

	ma := a[p : len(a)-suf]
	mb := b[p : len(b)-suf]
	steps := myersSteps(ma, mb)
	for _, st := range steps {
		switch st.tag {
		case '=':
			out = append(out, DiffLine{Type: "same", Text: st.s, OldLine: oi, NewLine: ni})
			oi++
			ni++
		case '-':
			out = append(out, DiffLine{Type: "del", Text: st.s, OldLine: oi})
			oi++
		case '+':
			out = append(out, DiffLine{Type: "add", Text: st.s, NewLine: ni})
			ni++
		}
	}

	for i := 0; i < suf; i++ {
		out = append(out, DiffLine{Type: "same", Text: a[len(a)-suf+i], OldLine: oi, NewLine: ni})
		oi++
		ni++
	}
	return out
}

func myersSteps(a, b []string) []diffStep {
	n, m := len(a), len(b)
	if n == 0 && m == 0 {
		return nil
	}
	// Fallback guard for huge completely divergent buffers: all removals then additions.
	if n+m > 200000 {
		return fallbackReplaceSteps(a, b)
	}
	maxD := n + m
	if maxD > maxDiffEditDistance {
		maxD = maxDiffEditDistance
	}
	offset := (n + m) + 1
	size := 2*(n+m) + 3
	v := make([]int, size)
	trace := make([][]int, 0, maxD+1)
	foundD := -1

outer:
	for d := 0; d <= maxD; d++ {
		trace = append(trace, append([]int(nil), v...))
		for k := -d; k <= d; k += 2 {
			var x int
			if k == -d || (k != d && v[offset+k-1] < v[offset+k+1]) {
				x = v[offset+k+1]
			} else {
				x = v[offset+k-1] + 1
			}
			y := x - k
			for x < n && y < m && a[x] == b[y] {
				x++
				y++
			}
			v[offset+k] = x
			if x >= n && y >= m {
				foundD = d
				break outer
			}
		}
	}
	if foundD < 0 {
		return fallbackReplaceSteps(a, b)
	}

	rev := make([]diffStep, 0, n+m)
	x, y := n, m
	for d := foundD; d > 0; d-- {
		vPrev := trace[d]
		k := x - y
		var prevK int
		if k == -d || (k != d && vPrev[offset+k-1] < vPrev[offset+k+1]) {
			prevK = k + 1
		} else {
			prevK = k - 1
		}
		prevX := vPrev[offset+prevK]
		prevY := prevX - prevK
		for x > prevX && y > prevY {
			rev = append(rev, diffStep{'=', a[x-1]})
			x--
			y--
		}
		if x == prevX {
			rev = append(rev, diffStep{'+', b[y-1]})
			y--
		} else {
			rev = append(rev, diffStep{'-', a[x-1]})
			x--
		}
	}
	for x > 0 && y > 0 {
		rev = append(rev, diffStep{'=', a[x-1]})
		x--
		y--
	}
	out := make([]diffStep, len(rev))
	for i := range rev {
		out[i] = rev[len(rev)-1-i]
	}
	return out
}

func fallbackReplaceSteps(a, b []string) []diffStep {
	out := make([]diffStep, 0, len(a)+len(b))
	for _, s := range a {
		out = append(out, diffStep{'-', s})
	}
	for _, s := range b {
		out = append(out, diffStep{'+', s})
	}
	return out
}

func cleanHistoryNote(note string) string {
	note = strings.Join(strings.Fields(note), " ")
	r := []rune(note)
	if len(r) > 120 {
		return string(r[:120])
	}
	return note
}

func readDiskTextForDiff(path string) (string, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return "", errors.New("读取当前文件失败: " + err.Error())
	}
	if fileExceedsReadLimit(int64(len(b))) {
		return "", errors.New("文件过大，无法对比差异")
	}
	return converter.DecodeTextToUTF8(b), nil
}

func (s *Server) GetHistoryDiff(req HistoryDiffRequest) (HistoryDiffResponse, error) {
	path := strings.TrimSpace(req.Path)
	if path == "" {
		s.mu.RLock()
		path = s.currentFilePath
		s.mu.RUnlock()
	}
	if path == "" {
		return HistoryDiffResponse{}, errors.New("未指定文档路径")
	}
	snapText, err := s.history.Get(path, req.ID)
	if err != nil {
		return HistoryDiffResponse{}, err
	}

	var oldText, newText string
	oldLabel, newLabel := "所选快照 "+req.ID, "当前内容"
	if strings.EqualFold(req.Target, "prev") {
		items := s.history.List(path)
		idx := -1
		for i, it := range items {
			if it.ID == req.ID {
				idx = i
				break
			}
		}
		if idx < 0 || idx+1 >= len(items) {
			return HistoryDiffResponse{Error: "该快照已是第一份历史记录，没有更早的快照可对比"}, nil
		}
		older, err := s.history.Get(path, items[idx+1].ID)
		if err != nil {
			return HistoryDiffResponse{}, err
		}
		oldText, newText = older, snapText
		oldLabel, newLabel = "上一份快照 "+items[idx+1].ID, "所选快照 "+req.ID
	} else {
		oldText = snapText
		if req.CurrentContent != nil {
			newText = *req.CurrentContent
		} else {
			newText, err = readDiskTextForDiff(path)
			if err != nil {
				return HistoryDiffResponse{}, err
			}
		}
	}

	lines := DiffLines(oldText, newText)
	if lines == nil {
		lines = []DiffLine{}
	}
	added, removed := 0, 0
	for _, l := range lines {
		if l.Type == "add" {
			added++
		} else if l.Type == "del" {
			removed++
		}
	}
	return HistoryDiffResponse{
		OK: true, Lines: lines, Added: added, Removed: removed,
		OldLabel: oldLabel, NewLabel: newLabel,
	}, nil
}
