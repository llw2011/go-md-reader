package parser

import (
	"regexp"
	"strings"
)

// FormatOptions controls Markdown formatting behavior.
// When Prose is true, plain-text Chinese prose refinements are enabled:
// half-width punctuation adjacent to CJK becomes full-width, straight quotes
// pair into curly Chinese quotes, asterisk separator runs split paragraphs,
// and plain prose paragraphs are separated by a single blank line.
type FormatOptions struct {
	Prose        bool     `json:"prose,omitempty"`
	StripHTML    bool     `json:"stripHtml,omitempty"`
	StripLinks   bool     `json:"stripLinks,omitempty"`
	CleanNoise   bool     `json:"cleanNoise,omitempty"`
	StripIndent  bool     `json:"stripIndent,omitempty"`
	CustomInline []string `json:"customInline,omitempty"`
	CustomLines  []string `json:"customLines,omitempty"`
}

// HasPreClean reports whether any pre-format text cleaning option is enabled.
func (o FormatOptions) HasPreClean() bool {
	return o.StripHTML || o.StripLinks || o.CleanNoise || o.StripIndent ||
		len(o.CustomInline) > 0 || len(o.CustomLines) > 0
}

var (
	reAsteriskRun        = regexp.MustCompile(`\*{5,}`)
	reAsteriskSepSplit   = regexp.MustCompile(`\s*\*{5,}\s*`)
	reMarkdownStructLine = regexp.MustCompile(`^\s*(#{1,6}\s|[-*+]\s|>\s*|\||` + "```" + `|~~~|\d+[.)]\s)`)
)

// LooksLikeChineseProse detects unpunctuated/plain-text Chinese articles that
// lack Markdown structure but contain heavy half-width punctuation or asterisk separators.
func LooksLikeChineseProse(src string) bool {
	if strings.Contains(src, "```") || strings.Contains(src, "~~~") {
		return false
	}
	hanCount := 0
	cjkHalfwidth := 0
	runes := []rune(src)
	for i, r := range runes {
		if isCJKRune(r) {
			hanCount++
			if i+1 < len(runes) {
				n := runes[i+1]
				if n == ',' || n == '!' || n == '?' || n == ';' || n == ':' || n == '.' || n == '"' {
					cjkHalfwidth++
				}
			}
		}
	}
	nonEmpty := 0
	structural := 0
	for _, ln := range strings.Split(src, "\n") {
		if strings.TrimSpace(ln) == "" {
			continue
		}
		nonEmpty++
		if reMarkdownStructLine.MatchString(ln) {
			structural++
		}
	}
	asteriskRuns := len(reAsteriskRun.FindAllString(src, -1))
	if nonEmpty == 0 || structural*5 > nonEmpty {
		return false
	}
	return hanCount >= 120 && (cjkHalfwidth >= 10 || asteriskRuns >= 2)
}

// splitProseSeparatorRuns splits a line on inline runs of 5+ asterisks (common web-novel
// or TXT paragraph separators) without touching code spans, URLs, or link destinations.
func splitProseSeparatorRuns(line string) []string {
	matches := reProtectedSpan.FindAllStringIndex(line, -1)
	isProtectedIdx := make([]bool, len(line))
	for _, m := range matches {
		for i := m[0]; i < m[1]; i++ {
			isProtectedIdx[i] = true
		}
	}
	sepMatches := reAsteriskSepSplit.FindAllStringIndex(line, -1)
	var cleanIdx [][2]int
	for _, m := range sepMatches {
		protectedHit := false
		for i := m[0]; i < m[1]; i++ {
			if isProtectedIdx[i] {
				protectedHit = true
				break
			}
		}
		if !protectedHit {
			cleanIdx = append(cleanIdx, [2]int{m[0], m[1]})
		}
	}
	if len(cleanIdx) == 0 {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			return nil
		}
		return []string{trimmed}
	}
	var parts []string
	pos := 0
	for _, m := range cleanIdx {
		part := strings.TrimSpace(line[pos:m[0]])
		if part != "" {
			parts = append(parts, part)
		}
		pos = m[1]
	}
	if tail := strings.TrimSpace(line[pos:]); tail != "" {
		parts = append(parts, tail)
	}
	return parts
}

// formatInlineForMode dispatches between standard Markdown inline formatting
// and Chinese plain-text prose punctuation cleanup.
func formatInlineForMode(line string, prose bool) string {
	if !prose {
		return formatInlineText(line)
	}
	if line == "" {
		return ""
	}
	matches := reProtectedSpan.FindAllStringIndex(line, -1)
	convertQuotes := strings.IndexFunc(line, isCJKRune) >= 0
	var b strings.Builder
	openQuote := false
	last := 0
	for _, m := range matches {
		if m[0] > last {
			b.WriteString(prosePunctGap(line[last:m[0]], &openQuote, convertQuotes))
		}
		b.WriteString(line[m[0]:m[1]])
		last = m[1]
	}
	if last < len(line) {
		b.WriteString(prosePunctGap(line[last:], &openQuote, convertQuotes))
	}
	// Reuse Pangu spacing on the assembled string; protected spans remain intact and skipped.
	return formatInlineText(b.String())
}

func isCJKPunctContext(r rune) bool {
	// CJK symbols block (U+3000..U+303F) and fullwidth forms (U+FF00..U+FF65), plus Han/kana/Hangul.
	if (r >= 0x3000 && r <= 0x303F) || (r >= 0xFF00 && r <= 0xFF65) {
		return true
	}
	return isCJKRune(r)
}

func prevNonSpaceRune(rs []rune, idx int) rune {
	for i := idx - 1; i >= 0; i-- {
		if rs[i] != ' ' && rs[i] != '\t' {
			return rs[i]
		}
	}
	return 0
}

func nextNonSpaceRune(rs []rune, idx int) rune {
	for i := idx; i < len(rs); i++ {
		if rs[i] != ' ' && rs[i] != '\t' {
			return rs[i]
		}
	}
	return 0
}

func prosePunctGap(gap string, openQuote *bool, convertQuotes bool) string {
	rs := []rune(gap)
	var out []rune

	for i := 0; i < len(rs); i++ {
		r := rs[i]
		switch r {
		case '.':
			j := i
			for j < len(rs) && rs[j] == '.' {
				j++
			}
			if j-i >= 3 && (isCJKPunctContext(prevNonSpaceRune(out, len(out))) || isCJKPunctContext(nextNonSpaceRune(rs, j))) {
				out = append(out, '…', '…')
				i = j - 1
				continue
			}
			prev := prevNonSpaceRune(out, len(out))
			if isCJKRune(prev) || prev == '”' || prev == '）' {
				out = append(out, '。')
				continue
			}
		case ',':
			prev := prevNonSpaceRune(out, len(out))
			next := nextNonSpaceRune(rs, i+1)
			isDigitComma := prev >= '0' && prev <= '9' && next >= '0' && next <= '9'
			if !isDigitComma && (isCJKPunctContext(prev) || isCJKPunctContext(next)) {
				out = append(out, '，')
				continue
			}
		case '!':
			if isCJKPunctContext(prevNonSpaceRune(out, len(out))) {
				out = append(out, '！')
				continue
			}
		case '?':
			if isCJKPunctContext(prevNonSpaceRune(out, len(out))) {
				out = append(out, '？')
				continue
			}
		case ':':
			if isCJKPunctContext(prevNonSpaceRune(out, len(out))) {
				out = append(out, '：')
				continue
			}
		case ';':
			if isCJKPunctContext(prevNonSpaceRune(out, len(out))) {
				out = append(out, '；')
				continue
			}
		case '"':
			if convertQuotes {
				if !*openQuote {
					out = append(out, '“')
				} else {
					out = append(out, '”')
				}
				*openQuote = !*openQuote
				continue
			}
		case '(':
			next := nextNonSpaceRune(rs, i+1)
			prev := prevNonSpaceRune(out, len(out))
			if isCJKRune(next) || ((next == '?' || next == '!') && isCJKPunctContext(prev)) {
				out = append(out, '（')
				continue
			}
		case ')':
			prev := prevNonSpaceRune(out, len(out))
			if isCJKRune(prev) || prev == '？' || prev == '！' {
				out = append(out, '）')
				continue
			}
		}
		out = append(out, r)
	}

	// Second pass: clean ASCII spaces around full-width punctuation and collapse repeated spaces in prose.
	var cleaned []rune
	for i := 0; i < len(out); i++ {
		if out[i] != ' ' && out[i] != '\t' {
			cleaned = append(cleaned, out[i])
			continue
		}
		j := i
		for j < len(out) && (out[j] == ' ' || out[j] == '\t') {
			j++
		}
		var prev rune
		if len(cleaned) > 0 {
			prev = cleaned[len(cleaned)-1]
		}
		var next rune
		if j < len(out) {
			next = out[j]
		}
		drop := false
		switch {
		case prev == 0:
			drop = true // trim leading gap spaces (caller handles line indentation)
		case prev == '（' || prev == '“' || prev == '‘':
			drop = true
		case next == '，' || next == '。' || next == '！' || next == '？' || next == '：' || next == '；' || next == '”' || next == '’' || next == '）':
			drop = true
		case (isFullWidthCloseOrTerm(prev) || prev == '）') && isCJKPunctContext(next):
			drop = true
		}
		if !drop {
			cleaned = append(cleaned, ' ')
		}
		i = j - 1
	}
	return string(cleaned)
}

func isFullWidthCloseOrTerm(r rune) bool {
	switch r {
	case '”', '’', '，', '。', '！', '？', '：', '；':
		return true
	}
	return false
}
