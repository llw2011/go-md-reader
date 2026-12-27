package parser

import (
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Pre-format text cleaning for scraped/plain TXT and HTML-contaminated text.
// Rules are generic patterns (tags, URLs, domain-shaped fragments, site banners)
// and user-supplied literal/regex rules — never tied to a specific site or book.

var (
	reHTMLBrTag        = regexp.MustCompile(`(?i)<br\s*/?>`)
	reHTMLPairedTag    = regexp.MustCompile(`<([a-zA-Z][a-zA-Z0-9]{0,20})(?:[ \t][^<>\n]{0,400})?>([^<>\n]{0,1000})</([a-zA-Z][a-zA-Z0-9]{0,20})\s*>`)
	reHTMLTagOnly      = regexp.MustCompile(`</?[a-zA-Z][a-zA-Z0-9-]*(?:[ \t][^<>\n]*)?/?>`)
	reHTMLBrokenTagTag = regexp.MustCompile(`</?[a-zA-Z]{1,12}</[a-zA-Z][a-zA-Z0-9]{0,20}>`)
	reHTMLOrphanClose  = regexp.MustCompile(`>([^<>\n]{0,40})</[a-zA-Z][a-zA-Z0-9]{0,20}>`)
	reHTMLTruncOpen    = regexp.MustCompile(`(^|[^<])([a-zA-Z]{1,12})>([^<>\n]{0,40})</[a-zA-Z][a-zA-Z0-9]{0,20}>`)
	reHTMLAttrTail     = regexp.MustCompile(`[ \t]+(?:href|src|target|rel|title)\s*=\s*(?:'[^'\n]*'|"[^"\n]*")[^<>\n]{0,120}?>`)
	reHTMLHashTail     = regexp.MustCompile(`[ \t]+[0-9a-fA-F]{4,16}\.(?:html?|php)?["']?[ \t]*>`)

	// Site banners like "某书库《www.example.com》" or "《https://example.com》".
	// Prefix stops at sentence-final punctuation so preceding prose is never swallowed.
	reSiteBanner = regexp.MustCompile(`(?i)[^《》\n。！？!?]{0,12}《[^》\n]{0,80}(?:www\.|https?://|\.com|\.net|\.cn|\.org|\.cc)[^》\n]{0,40}》`)

	// Bare URL / domain removal for StripLinks.
	reBareHTTPURL    = regexp.MustCompile(`(?i)(?:https?://|www\.)[a-z0-9][a-z0-9._~:/?#@!$&'()*+,;=%-]*`)
	reBareDomainURL  = regexp.MustCompile(`(?i)[a-z0-9][a-z0-9-]{0,30}\.(?:com|net|org|cn|cc|io|net\.cn|com\.cn)(?:/[a-zA-Z0-9_/?&=%#.-]*)?`)
	reMarkdownLink   = regexp.MustCompile(`(!?)\[([^\]\n]{0,200})\]\([^()\n]{1,1000}\)`)
	reLinkBlankRun   = regexp.MustCompile(`[ \t]{2,}`)
	reLinkPunctSpace = regexp.MustCompile(`[ \t]+([，。！？；：、])`)
	reEmptyBrackets  = regexp.MustCompile(`《\s*》`)

	// Inline obfuscated domain fragment candidate: short ASCII-ish token with a dot/question
	// wrapper and digits+letters core (e.g. ".12abcd?", "12abcd."). Checked further in code.
	reFragCandidate = regexp.MustCompile(`[.?][a-zA-Z0-9]{1,12}[.?]|[.?]?\d{2,6}[a-zA-Z]{2,8}[.?]`)

	reJunkPunctOnly = regexp.MustCompile(`^[.?]{1,4}$`)
	reDomainBody    = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9-]{0,28}\.[a-zA-Z]{2,10}$`)
	reDigitsLetters = regexp.MustCompile(`^\d{1,6}[a-zA-Z]{2,8}$`)

	reInlineCodeOrMath = regexp.MustCompile("`+[^`\\n]*`+|\\$[^$\\n]+\\$")

	commonHTMLEntities = strings.NewReplacer(
		"&nbsp;", " ", "&ensp;", " ", "&emsp;", " ",
		"&lt;", "<", "&gt;", ">", "&quot;", `"`, "&#39;", "'", "&amp;", "&",
	)

	reHTMLNumericEntity = regexp.MustCompile(`&#(\d{1,7});`)
)

// normalizeFullwidthASCII folds U+FF01..U+FF5E to ASCII equivalents without changing rune count.
func normalizeFullwidthASCII(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= 0xFF01 && r <= 0xFF5E {
			return r - 0xFEE0
		}
		if r == 0x3000 {
			return ' '
		}
		return r
	}, s)
}

func isASCIIAlnumByte(b byte) bool {
	return (b >= '0' && b <= '9') || (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}

// isDomainFragmentInner detects tag/fragment inner text that is a domain fragment
// or pure ASCII dot/question residue (no Han characters).
func isDomainFragmentInner(norm string) bool {
	trimmed := strings.TrimSpace(norm)
	if trimmed == "" {
		return false
	}
	if strings.IndexFunc(trimmed, isCJKRune) >= 0 {
		return false
	}
	if strings.ContainsAny(trimmed, " \t/\\") {
		return false
	}
	if reDomainBody.MatchString(strings.Trim(trimmed, ".?!")) {
		return true
	}
	return false
}

// cleanHTMLTagInner returns inner text to keep, or "" when inner is noise residue.
func cleanHTMLTagInner(inner string) string {
	trim := strings.TrimSpace(inner)
	if trim == "" {
		return ""
	}
	norm := normalizeFullwidthASCII(trim)
	if reJunkPunctOnly.MatchString(norm) || isDomainFragmentInner(norm) {
		return ""
	}
	return inner
}

func stripHTMLNoiseFromLine(line string) string {
	line = commonHTMLEntities.Replace(line)
	line = reHTMLNumericEntity.ReplaceAllStringFunc(line, func(m string) string {
		n, err := strconv.Atoi(m[2 : len(m)-1])
		if err != nil || n <= 0 || n > 0x10FFFF {
			return ""
		}
		return string(rune(n))
	})
	line = reHTMLBrTag.ReplaceAllString(line, "\n")

	// Paired tags: unwrap real text, drop empty/script/style/junk-fragment pairs.
	for pass := 0; pass < 4; pass++ {
		matches := reHTMLPairedTag.FindAllStringSubmatchIndex(line, -1)
		if len(matches) == 0 {
			break
		}
		var b strings.Builder
		last := 0
		for _, m := range matches {
			// Submatch layout: 0,1 whole; 2,3 openName; 4,5 inner; 6,7 closeName.
			openName := line[m[2]:m[3]]
			closeName := line[m[6]:m[7]]
			inner := line[m[4]:m[5]]
			b.WriteString(line[last:m[0]])
			last = m[1]
			tagLower := strings.ToLower(openName)
			if tagLower == "script" || tagLower == "style" {
				continue
			}
			if !strings.EqualFold(openName, closeName) {
				// Mismatched tags: strip tags, keep non-junk inner.
				b.WriteString(cleanHTMLTagInner(inner))
				continue
			}
			b.WriteString(cleanHTMLTagInner(inner))
		}
		b.WriteString(line[last:])
		next := b.String()
		changed := next != line
		line = next
		if !changed {
			break
		}
	}

	// Broken / truncated tag fragments left by scraper sanitizers.
	line = reHTMLBrokenTagTag.ReplaceAllString(line, "")
	line = reHTMLTruncOpen.ReplaceAllStringFunc(line, func(m string) string {
		sub := reHTMLTruncOpen.FindStringSubmatch(m)
		if len(sub) < 4 {
			return m
		}
		return sub[1] + cleanHTMLTagInner(sub[3])
	})
	line = reHTMLOrphanClose.ReplaceAllString(line, "")
	line = reHTMLAttrTail.ReplaceAllString(line, "")
	line = reHTMLHashTail.ReplaceAllString(line, "")
	line = reHTMLTagOnly.ReplaceAllString(line, "")
	return line
}

// cleanDomainFragments removes short obfuscated domain fragments embedded between
// characters, operating on fullwidth-normalized text while mapping byte offsets
// back to the original UTF-8 string.
func cleanDomainFragments(line string) string {
	if line == "" {
		return line
	}
	origRunes := []rune(line)
	normRunes := make([]rune, len(origRunes))
	normByteStart := make([]int, len(origRunes)+1)
	origByteStart := make([]int, len(origRunes)+1)
	nb := 0
	ob := 0
	for i, r := range origRunes {
		normByteStart[i] = nb
		origByteStart[i] = ob
		nr := r
		if r >= 0xFF01 && r <= 0xFF5E {
			nr = r - 0xFEE0
		}
		normRunes[i] = nr
		nb += utf8.RuneLen(nr)
		ob += utf8.RuneLen(r)
	}
	normByteStart[len(origRunes)] = nb
	origByteStart[len(origRunes)] = ob
	normStr := string(normRunes)

	matches := reFragCandidate.FindAllStringIndex(normStr, -1)
	if len(matches) == 0 {
		return line
	}
	var spans [][2]int
	for _, m := range matches {
		start, end := m[0], m[1]
		if start > 0 && isASCIIAlnumByte(normStr[start-1]) {
			continue
		}
		if end < len(normStr) && isASCIIAlnumByte(normStr[end]) {
			continue
		}
		tok := normStr[start:end]
		if !strings.ContainsAny(tok, ".?") {
			continue
		}
		hasDigit, hasLetter := false, false
		for i := 0; i < len(tok); i++ {
			if tok[i] >= '0' && tok[i] <= '9' {
				hasDigit = true
			} else if (tok[i] >= 'a' && tok[i] <= 'z') || (tok[i] >= 'A' && tok[i] <= 'Z') {
				hasLetter = true
			}
		}
		if !hasDigit || !hasLetter {
			continue
		}
		core := strings.Trim(tok, ".?")
		if !reDigitsLetters.MatchString(core) {
			continue
		}
		// Map normalized byte offsets back to rune indices then original byte offsets.
		si := runeIndexAtNormByte(normByteStart, start)
		ei := runeIndexAtNormByte(normByteStart, end)
		if si >= 0 && ei > si {
			spans = append(spans, [2]int{origByteStart[si], origByteStart[ei]})
		}
	}
	if len(spans) == 0 {
		return line
	}
	var b strings.Builder
	last := 0
	for _, sp := range spans {
		if sp[0] < last {
			continue
		}
		b.WriteString(line[last:sp[0]])
		last = sp[1]
	}
	b.WriteString(line[last:])
	return b.String()
}

func runeIndexAtNormByte(starts []int, pos int) int {
	lo, hi := 0, len(starts)-1
	for lo <= hi {
		mid := (lo + hi) / 2
		if starts[mid] == pos {
			return mid
		}
		if starts[mid] < pos {
			lo = mid + 1
		} else {
			hi = mid - 1
		}
	}
	return -1
}

func cleanNoiseInline(text string) string {
	text = reSiteBanner.ReplaceAllString(text, "")
	text = reEmptyBrackets.ReplaceAllString(text, "")
	text = cleanDomainFragments(text)
	return text
}

func stripLinksInline(text string) string {
	text = reMarkdownLink.ReplaceAllStringFunc(text, func(m string) string {
		sub := reMarkdownLink.FindStringSubmatch(m)
		if len(sub) < 3 {
			return ""
		}
		if sub[1] == "!" {
			return ""
		}
		return sub[2]
	})
	text = reBareHTTPURL.ReplaceAllString(text, "")
	text = reBareDomainURL.ReplaceAllString(text, "")
	text = reLinkBlankRun.ReplaceAllString(text, " ")
	text = reLinkPunctSpace.ReplaceAllString(text, "$1")
	return text
}

func mapOutsideInlineProtected(line string, fn func(string) string) string {
	matches := reInlineCodeOrMath.FindAllStringIndex(line, -1)
	if len(matches) == 0 {
		return fn(line)
	}
	var b strings.Builder
	last := 0
	for _, m := range matches {
		if m[0] > last {
			b.WriteString(fn(line[last:m[0]]))
		}
		b.WriteString(line[m[0]:m[1]])
		last = m[1]
	}
	if last < len(line) {
		b.WriteString(fn(line[last:]))
	}
	return b.String()
}

func compileCustomRule(raw string) *regexp.Regexp {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil
	}
	if len(s) >= 2 && strings.HasPrefix(s, "/") && strings.HasSuffix(s, "/") {
		expr := s[1 : len(s)-1]
		if expr != "" {
			if re, err := regexp.Compile(expr); err == nil {
				return re
			}
			// Invalid regex falls back to literal matching of the inner text.
			return regexp.MustCompile(regexp.QuoteMeta(expr))
		}
	}
	return regexp.MustCompile(regexp.QuoteMeta(s))
}

func compileCustomRules(list []string) []*regexp.Regexp {
	var out []*regexp.Regexp
	for i, item := range list {
		if i >= 200 {
			break
		}
		if len(item) > 200 {
			item = item[:200]
		}
		if re := compileCustomRule(item); re != nil {
			out = append(out, re)
		}
	}
	return out
}

// preCleanFormatText runs noise/HTML/link/indent/custom cleaning on non-code,
// non-frontmatter lines before Markdown structural formatting.
func preCleanFormatText(normalized string, opts FormatOptions) string {
	lines := strings.Split(normalized, "\n")
	out := make([]string, 0, len(lines))
	inlineRules := compileCustomRules(opts.CustomInline)
	lineRules := compileCustomRules(opts.CustomLines)

	applyCustomInline := func(s string) string {
		for _, re := range inlineRules {
			s = re.ReplaceAllString(s, "")
		}
		return s
	}
	matchesLineRule := func(trimmed string) bool {
		for _, re := range lineRules {
			if re.MatchString(trimmed) {
				return true
			}
		}
		return false
	}

	// 1. Preserve leading YAML/TOML frontmatter verbatim.
	i := 0
	if len(lines) >= 3 && (strings.TrimSpace(lines[0]) == "---" || strings.TrimSpace(lines[0]) == "+++") {
		delim := strings.TrimSpace(lines[0])
		endIdx := -1
		for j := 1; j < len(lines); j++ {
			if strings.TrimSpace(lines[j]) == delim {
				endIdx = j
				break
			}
		}
		if endIdx != -1 {
			out = append(out, lines[:endIdx+1]...)
			i = endIdx + 1
		}
	}

	for ; i < len(lines); i++ {
		line := lines[i]
		// 2. Fenced code blocks pass through verbatim.
		if m := reFenceStart.FindStringSubmatch(line); m != nil {
			out = append(out, line)
			fenceChar := m[2][0]
			fenceLen := len(m[2])
			i++
			for ; i < len(lines); i++ {
				out = append(out, lines[i])
				if isFenceClose(lines[i], fenceChar, fenceLen) {
					break
				}
			}
			continue
		}

		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			out = append(out, "")
			continue
		}
		if len(lineRules) > 0 && matchesLineRule(trimmed) {
			continue
		}

		if opts.StripIndent && !isCleanPreservedIndentLine(line) {
			line = strings.TrimLeft(line, " \t\u3000")
		}

		if opts.StripHTML {
			line = stripHTMLNoiseFromLine(line)
		} else if opts.CleanNoise {
			line = reHTMLAttrTail.ReplaceAllString(line, "")
			line = reHTMLHashTail.ReplaceAllString(line, "")
		}

		// Banner removal must run before URL stripping so 《...》 brackets aren't left half-eaten.
		if opts.CleanNoise || len(inlineRules) > 0 {
			line = mapOutsideInlineProtected(line, func(seg string) string {
				if opts.CleanNoise {
					seg = cleanNoiseInline(seg)
				}
				if len(inlineRules) > 0 {
					seg = applyCustomInline(seg)
				}
				return seg
			})
		}
		if opts.StripLinks {
			line = mapOutsideInlineProtected(line, stripLinksInline)
		}

		// <br> or cleaned block splits may produce multiple physical lines.
		parts := strings.Split(line, "\n")
		for _, p := range parts {
			// Drop lines reduced to bare punctuation brackets or whitespace after noise removal,
			// unless they were originally meaningful (e.g. punctuation-only prose lines).
			out = append(out, strings.TrimRight(p, " \t"))
		}
	}
	return strings.Join(out, "\n")
}

func isCleanPreservedIndentLine(line string) bool {
	if isListLikeLine(line) || reHRLine.MatchString(line) {
		return true
	}
	trimmed := strings.TrimSpace(line)
	if strings.HasPrefix(trimmed, ">") || trimmed == "$$" {
		return true
	}
	if m := reHeadingLine.FindStringSubmatch(line); m != nil && !strings.HasPrefix(m[2], "#") && !strings.HasPrefix(m[2], "!") {
		return true
	}
	return false
}
