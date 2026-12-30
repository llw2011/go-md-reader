package parser

import (
	"bytes"
	stdhtml "html"
	"net/url"
	"sort"
	"strconv"
	"strings"

	chromahtml "github.com/alecthomas/chroma/v2/formatters/html"
	mathjax "github.com/litao91/goldmark-mathjax"
	"github.com/yuin/goldmark"
	emoji "github.com/yuin/goldmark-emoji"
	highlighting "github.com/yuin/goldmark-highlighting/v2"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	east "github.com/yuin/goldmark/extension/ast"
	"github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/renderer/html"
	"github.com/yuin/goldmark/text"
)

// TOCItem represents a Table of Contents entry
type TOCItem struct {
	Level int    `json:"level"`
	ID    string `json:"id"`
	Title string `json:"title"`
}

// ParseResult holds the rendered HTML and extracted TOC
type ParseResult struct {
	HTML      string    `json:"html"`
	TOC       []TOCItem `json:"toc"`
	WordCount int       `json:"wordCount"`
}

// MarkdownParser encapsulates goldmark parser instance
type MarkdownParser struct {
	md          goldmark.Markdown
	mediaPrefix string
}

// NewMarkdownParser creates a parser with GFM, Chroma syntax highlighting, and auto IDs
func NewMarkdownParser() *MarkdownParser {
	return NewMarkdownParserWithMediaPrefix("/media/")
}

// NewMarkdownParserWithMediaPrefix creates a parser that rewrites relative image links using prefix.
func NewMarkdownParserWithMediaPrefix(prefix string) *MarkdownParser {
	cleanPrefix := strings.TrimSpace(prefix)
	if cleanPrefix == "" {
		cleanPrefix = "/media/"
	} else if !strings.HasSuffix(cleanPrefix, "/") {
		cleanPrefix += "/"
	}

	md := goldmark.New(
		goldmark.WithExtensions(
			extension.GFM,
			extension.Footnote,
			emoji.Emoji,
			mathjax.MathJax,
			highlighting.NewHighlighting(
				highlighting.WithFormatOptions(
					chromahtml.WithClasses(true),
				),
			),
		),
		goldmark.WithParserOptions(
			parser.WithAutoHeadingID(),
		),
		goldmark.WithRendererOptions(
			html.WithUnsafe(),
			html.WithHardWraps(),
		),
	)
	return &MarkdownParser{md: md, mediaPrefix: cleanPrefix}
}

// extractNodeText recursively extracts plain text from an AST node
func extractNodeText(n ast.Node, source []byte) string {
	var buf bytes.Buffer
	for c := n.FirstChild(); c != nil; c = c.NextSibling() {
		if t, ok := c.(*ast.Text); ok {
			buf.Write(t.Segment.Value(source))
		} else {
			buf.WriteString(extractNodeText(c, source))
		}
	}
	return buf.String()
}

// Parse processes raw markdown and returns HTML + TOC + word count
func (p *MarkdownParser) Parse(source []byte) (*ParseResult, error) {
	frontmatterHTML, body, lineOffset := extractFrontmatter(source)
	lineStarts := buildLineStartOffsets(body)
	reader := text.NewReader(body)
	doc := p.md.Parser().Parse(reader)

	var toc []TOCItem

	// Walk AST to extract TOC and rewrite relative local image paths to /media/
	ast.Walk(doc, func(n ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}

		switch n.Kind() {
		case ast.KindHeading, ast.KindParagraph, ast.KindListItem, ast.KindThematicBreak, east.KindTable:
			if off, ok := nodeStartOffset(n); ok {
				ln := lineOffset + offsetToLineIndex(lineStarts, off)
				n.SetAttributeString("data-sl", strconv.Itoa(ln))
			}
		}

		switch n.Kind() {
		case ast.KindHeading:
			h := n.(*ast.Heading)
			idAttr, exists := h.AttributeString("id")
			id := ""
			if exists {
				if b, ok := idAttr.([]byte); ok {
					id = string(b)
				}
			}
			titleText := strings.TrimSpace(extractNodeText(h, body))
			if titleText != "" {
				toc = append(toc, TOCItem{
					Level: h.Level,
					ID:    id,
					Title: titleText,
				})
			}

		case ast.KindImage:
			img := n.(*ast.Image)
			img.Destination = []byte(rewriteLocalMediaURLWithPrefix(string(img.Destination), p.mediaPrefix))
		}

		return ast.WalkContinue, nil
	})

	var htmlBuf bytes.Buffer
	if frontmatterHTML != "" {
		htmlBuf.WriteString(frontmatterHTML)
	}
	if err := p.md.Renderer().Render(&htmlBuf, body, doc); err != nil {
		return nil, err
	}

	// Defense in depth: rendered Markdown is injected into the WebView2 document that hosts
	// the native RPC bridge, so every document passes through the strict allowlist sanitizer
	// before reaching the frontend (no scripts, event handlers, frames, forms, or unsafe URLs).
	safeHTML := sanitizeHTML(htmlBuf.String())

	runeCount := len([]rune(string(source)))

	return &ParseResult{
		HTML:      safeHTML,
		TOC:       toc,
		WordCount: runeCount,
	}, nil
}

type fmEntry struct {
	Key   string
	Value string
}

// extractFrontmatter parses a leading YAML frontmatter block into a safe HTML summary card.
// The third return value is the 0-based source line index where the returned body begins.
func extractFrontmatter(source []byte) (string, []byte, int) {
	trimmed := bytes.TrimPrefix(source, []byte("\xEF\xBB\xBF"))
	normalized := strings.ReplaceAll(string(trimmed), "\r\n", "\n")
	if !strings.HasPrefix(normalized, "---\n") {
		return "", source, 0
	}

	rest := normalized[4:]
	endIdx := strings.Index(rest, "\n---\n")
	endLen := 5
	if endIdx < 0 {
		if strings.HasSuffix(rest, "\n---") {
			endIdx = len(rest) - 4
			endLen = 4
		} else {
			return "", source, 0
		}
	}

	bodyStart := 4 + endIdx + endLen
	lineOffset := strings.Count(normalized[:bodyStart], "\n")
	body := []byte(rest[endIdx+endLen:])

	block := rest[:endIdx]
	lines := strings.Split(block, "\n")
	var entries []fmEntry
	for _, line := range lines {
		t := strings.TrimSpace(line)
		if t == "" || strings.HasPrefix(t, "#") {
			continue
		}
		colonIdx := strings.IndexByte(t, ':')
		if colonIdx <= 0 {
			continue
		}
		key := strings.TrimSpace(t[:colonIdx])
		val := strings.TrimSpace(t[colonIdx+1:])
		val = strings.Trim(val, `"'`)
		if key != "" {
			entries = append(entries, fmEntry{Key: key, Value: val})
		}
	}

	if len(entries) == 0 {
		return "", source, 0
	}

	var sb strings.Builder
	sb.WriteString(`<details class="doc-frontmatter" open><summary>📋 文档属性 (Frontmatter)</summary><div class="frontmatter-grid">`)
	for _, e := range entries {
		sb.WriteString(`<div class="fm-item"><span class="fm-key">`)
		sb.WriteString(stdhtml.EscapeString(e.Key))
		sb.WriteString(`</span><span class="fm-val">`)
		sb.WriteString(stdhtml.EscapeString(e.Value))
		sb.WriteString(`</span></div>`)
	}
	sb.WriteString(`</div></details>`)
	return sb.String(), body, lineOffset
}

func buildLineStartOffsets(b []byte) []int {
	starts := []int{0}
	for i, c := range b {
		if c == '\n' {
			starts = append(starts, i+1)
		}
	}
	return starts
}

func offsetToLineIndex(lineStarts []int, off int) int {
	idx := sort.Search(len(lineStarts), func(i int) bool { return lineStarts[i] > off }) - 1
	if idx < 0 {
		return 0
	}
	return idx
}

// nodeStartOffset finds the byte offset in the parsed source where a block begins,
// descending into container nodes (such as ListItem) that own no direct line segments.
func nodeStartOffset(n ast.Node) (int, bool) {
	if n == nil {
		return 0, false
	}
	if lines := n.Lines(); lines != nil && lines.Len() > 0 {
		return lines.At(0).Start, true
	}
	if t, ok := n.(*ast.Text); ok {
		return t.Segment.Start, true
	}
	for c := n.FirstChild(); c != nil; c = c.NextSibling() {
		if off, ok := nodeStartOffset(c); ok {
			return off, true
		}
	}
	return 0, false
}

// rewriteLocalMediaURL converts relative local image paths into properly segment-escaped /media/ URLs.
func rewriteLocalMediaURL(dest string) string {
	return rewriteLocalMediaURLWithPrefix(dest, "/media/")
}

func rewriteLocalMediaURLWithPrefix(dest, prefix string) string {
	lower := strings.ToLower(strings.TrimSpace(dest))
	if lower == "" ||
		strings.HasPrefix(lower, "http://") ||
		strings.HasPrefix(lower, "https://") ||
		strings.HasPrefix(lower, "data:") ||
		strings.HasPrefix(lower, "//") ||
		strings.HasPrefix(lower, "/media/") ||
		strings.HasPrefix(lower, "media/") {
		return dest
	}

	suffix := ""
	pathPart := dest
	if idx := strings.IndexAny(pathPart, "?#"); idx >= 0 {
		suffix = pathPart[idx:]
		pathPart = pathPart[:idx]
	}

	pathPart = strings.ReplaceAll(pathPart, "\\", "/")
	if unescaped, err := url.PathUnescape(pathPart); err == nil {
		pathPart = unescaped
	}
	for strings.HasPrefix(pathPart, "./") {
		pathPart = strings.TrimPrefix(pathPart, "./")
	}
	pathPart = strings.TrimLeft(pathPart, "/")

	rawSegs := strings.Split(pathPart, "/")
	escapedSegs := make([]string, 0, len(rawSegs))
	for _, seg := range rawSegs {
		if seg == "" || seg == "." {
			continue
		}
		escapedSegs = append(escapedSegs, url.PathEscape(seg))
	}
	if len(escapedSegs) == 0 {
		return dest
	}
	return prefix + strings.Join(escapedSegs, "/") + suffix
}
