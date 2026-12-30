package parser

import (
	stdhtml "html"
	"strings"
	"unicode"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// sanitizeAllowTags is the allowlist of HTML elements that Markdown rendering may emit.
// Everything not listed here is either unwrapped (children kept) or dropped entirely when
// it is a scripting/embedding container.
var sanitizeAllowTags = map[string]bool{
	"a": true, "abbr": true, "article": true, "aside": true, "b": true, "blockquote": true,
	"br": true, "caption": true, "center": true, "code": true, "col": true, "colgroup": true,
	"dd": true, "del": true, "details": true, "div": true, "dl": true, "dt": true,
	"em": true, "figcaption": true, "figure": true, "footer": true, "h1": true, "h2": true,
	"h3": true, "h4": true, "h5": true, "h6": true, "header": true, "hr": true, "i": true,
	"img": true, "input": true, "ins": true, "kbd": true, "li": true, "main": true,
	"mark": true, "nav": true, "ol": true, "p": true, "picture": true, "pre": true,
	"q": true, "rp": true, "rt": true, "ruby": true, "s": true, "samp": true,
	"section": true, "small": true, "source": true, "span": true, "strike": true,
	"strong": true, "sub": true, "summary": true, "sup": true, "table": true,
	"tbody": true, "td": true, "tfoot": true, "th": true, "thead": true, "time": true,
	"tr": true, "tt": true, "u": true, "ul": true, "var": true, "video": true, "audio": true,
	"wbr": true,
}

// sanitizeDropSubtreeTags are elements whose entire subtree is removed (scripts, styles,
// frames, embedded objects, forms, and other active/vector containers).
var sanitizeDropSubtreeTags = map[string]bool{
	"script": true, "style": true, "iframe": true, "frame": true, "frameset": true,
	"object": true, "embed": true, "applet": true, "form": true, "button": true,
	"textarea": true, "select": true, "option": true, "optgroup": true, "meta": true,
	"link": true, "base": true, "title": true, "head": true, "html": true, "body": true,
	"noscript": true, "template": true, "svg": true, "math": true, "canvas": true,
	"portal": true, "dialog": true, "marquee": true, "plaintext": true, "xmp": true,
	"noembed": true, "noframes": true, "param": true, "track": true, "map": true, "area": true,
}

// sanitizeTagAttrs lists per-tag attributes that survive sanitization. The global
// "class" and "title" attributes are always allowed (class is character-filtered).
var sanitizeTagAttrs = map[string]map[string]bool{
	"a":        {"href": true, "id": true},
	"img":      {"src": true, "alt": true, "width": true, "height": true, "loading": true},
	"input":    {"type": true, "checked": true, "disabled": true},
	"ol":       {"start": true},
	"li":       {"value": true, "id": true},
	"td":       {"align": true, "colspan": true, "rowspan": true},
	"th":       {"align": true, "colspan": true, "rowspan": true},
	"details":  {"open": true},
	"col":      {"span": true, "width": true},
	"colgroup": {"span": true},
	"video":    {"src": true, "controls": true, "poster": true, "loop": true, "muted": true, "preload": true, "width": true, "height": true},
	"audio":    {"src": true, "controls": true, "loop": true, "muted": true, "preload": true},
	"source":   {"src": true, "type": true},
	"time":     {"datetime": true},
	"sup":      {"id": true},
	"h1":       {"id": true},
	"h2":       {"id": true},
	"h3":       {"id": true},
	"h4":       {"id": true},
	"h5":       {"id": true},
	"h6":       {"id": true},
}

// sanitizeHTML parses rendered HTML and rebuilds it from a strict allowlist, removing all
// event handlers, inline styles, scripts, frames, forms and unsafe URL schemes.
func sanitizeHTML(src string) string {
	context := &html.Node{Type: html.ElementNode, Data: "div", DataAtom: atom.Div}
	nodes, err := html.ParseFragment(strings.NewReader(src), context)
	if err != nil {
		// Never fall back to raw HTML: escape the whole payload as plain text.
		return stdhtml.EscapeString(src)
	}

	var out strings.Builder
	for _, n := range nodes {
		sanitizeNode(&out, n)
	}
	return out.String()
}

func sanitizeNode(out *strings.Builder, n *html.Node) {
	switch n.Type {
	case html.TextNode:
		_ = html.Render(out, n)
	case html.ElementNode:
		tag := strings.ToLower(n.Data)
		if sanitizeDropSubtreeTags[tag] {
			return
		}
		if tag == "input" {
			if !sanitizeInputNode(out, n) {
				return
			}
			return
		}
		if !sanitizeAllowTags[tag] {
			// Unknown but non-active wrapper: keep its sanitized children.
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				sanitizeNode(out, c)
			}
			return
		}
		attrs := sanitizeAttributes(tag, n.Attr)
		out.WriteByte('<')
		out.WriteString(tag)
		for _, a := range attrs {
			out.WriteByte(' ')
			out.WriteString(a.Key)
			out.WriteString(`="`)
			out.WriteString(stdhtml.EscapeString(a.Val))
			out.WriteByte('"')
		}
		out.WriteByte('>')
		if voidElements[tag] {
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			sanitizeNode(out, c)
		}
		out.WriteString("</")
		out.WriteString(tag)
		out.WriteByte('>')
	default:
		// Comments, doctypes, etc. are dropped.
	}
}

var voidElements = map[string]bool{
	"area": true, "base": true, "br": true, "col": true, "embed": true, "hr": true,
	"img": true, "input": true, "link": true, "meta": true, "source": true, "track": true, "wbr": true,
}

// sanitizeInputNode keeps only disabled checkboxes used by GFM task lists.
func sanitizeInputNode(out *strings.Builder, n *html.Node) bool {
	isCheckbox := false
	checked := false
	disabled := false
	for _, a := range n.Attr {
		key := strings.ToLower(a.Key)
		val := strings.ToLower(strings.TrimSpace(a.Val))
		switch key {
		case "type":
			if val == "checkbox" {
				isCheckbox = true
			}
		case "checked":
			checked = true
		case "disabled":
			disabled = true
		}
	}
	if !isCheckbox {
		return false
	}
	out.WriteString(`<input type="checkbox"`)
	if checked {
		out.WriteString(` checked=""`)
	}
	if disabled {
		out.WriteString(` disabled=""`)
	}
	out.WriteString(`>`)
	return true
}

func sanitizeAttributes(tag string, attrs []html.Attribute) []html.Attribute {
	allowed := sanitizeTagAttrs[tag]
	seen := make(map[string]bool, len(attrs))
	result := make([]html.Attribute, 0, len(attrs))

	for _, a := range attrs {
		key := strings.ToLower(a.Key)
		if strings.HasPrefix(key, "on") || key == "style" || key == "srcdoc" || key == "formaction" || key == "xlink:href" {
			continue
		}
		if seen[key] {
			continue
		}
		ok := key == "class" || key == "title" || key == "data-sl"
		if !ok && allowed != nil {
			ok = allowed[key]
		}
		if !ok {
			continue
		}
		if key == "data-sl" && !isDigits(a.Val) {
			continue
		}

		val := a.Val
		switch key {
		case "class":
			val = sanitizeClass(val)
			if val == "" {
				continue
			}
		case "id":
			val = sanitizeID(val)
			if val == "" {
				continue
			}
			// Non-heading ids are only kept for GFM footnote anchors (fn:1 / fnref:1) so
			// document content cannot shadow application element ids.
			if tag != "h1" && tag != "h2" && tag != "h3" && tag != "h4" && tag != "h5" && tag != "h6" {
				if !strings.HasPrefix(val, "fn:") && !strings.HasPrefix(val, "fnref:") {
					continue
				}
			}
		case "href":
			if !isSafeHref(val) {
				continue
			}
			val = strings.TrimSpace(val)
		case "src", "poster":
			if !isSafeMediaURL(val) {
				continue
			}
			val = strings.TrimSpace(val)
		case "type":
			if tag == "source" {
				// Only media MIME types for <source>.
				lt := strings.ToLower(strings.TrimSpace(val))
				if !strings.HasPrefix(lt, "video/") && !strings.HasPrefix(lt, "audio/") {
					continue
				}
			}
		case "align":
			lv := strings.ToLower(strings.TrimSpace(val))
			if lv != "left" && lv != "center" && lv != "right" {
				continue
			}
			val = lv
		case "width", "height", "colspan", "rowspan", "start", "span", "value":
			val = sanitizeNumeric(val)
			if val == "" {
				continue
			}
		case "loading":
			lv := strings.ToLower(strings.TrimSpace(val))
			if lv != "lazy" && lv != "eager" {
				continue
			}
			val = lv
		case "preload":
			lv := strings.ToLower(strings.TrimSpace(val))
			if lv != "none" && lv != "metadata" && lv != "auto" {
				continue
			}
			val = lv
		}

		seen[key] = true
		result = append(result, html.Attribute{Key: key, Val: val})
	}
	return result
}

func sanitizeClass(val string) string {
	var b strings.Builder
	for _, r := range val {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == ' ' {
			b.WriteRune(r)
		}
	}
	fields := strings.Fields(b.String())
	if len(fields) > 12 {
		fields = fields[:12]
	}
	out := strings.Join(fields, " ")
	if len(out) > 200 {
		out = out[:200]
	}
	return out
}

// sanitizeID allows heading/footnote anchor ids (letters, digits, CJK, - _ : .) but blocks
// names that could collide with window globals (leading underscores).
func sanitizeID(val string) string {
	v := strings.TrimSpace(val)
	if v == "" || strings.HasPrefix(v, "_") || len(v) > 200 {
		return ""
	}
	for _, r := range v {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '-' || r == '_' || r == ':' || r == '.' {
			continue
		}
		return ""
	}
	return v
}

func sanitizeNumeric(val string) string {
	v := strings.TrimSpace(val)
	if v == "" || len(v) > 12 {
		return ""
	}
	for _, r := range v {
		if r < '0' || r > '9' {
			return ""
		}
	}
	return v
}

// extractScheme returns the lowercased URL scheme if the value starts with one, after
// stripping ASCII control characters and whitespace that browsers may ignore.
func extractScheme(raw string) string {
	var b strings.Builder
	for _, r := range raw {
		if r <= 0x20 || r == 0x7f {
			continue
		}
		b.WriteRune(r)
	}
	s := b.String()
	colon := strings.IndexByte(s, ':')
	if colon <= 0 {
		return ""
	}
	for i, r := range s[:colon] {
		if i == 0 && !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z')) {
			return ""
		}
		if !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '+' || r == '-' || r == '.') {
			return ""
		}
	}
	return strings.ToLower(s[:colon])
}

// isSafeHref permits anchors, relative paths, http(s) and mailto links.
func isSafeHref(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	scheme := extractScheme(trimmed)
	switch scheme {
	case "":
		return true
	case "http", "https", "mailto":
		return true
	default:
		return false
	}
}

// isSafeMediaURL permits http(s), safe raster data URLs, and local/relative paths.
func isSafeMediaURL(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	// Strip whitespace/control chars for scheme detection only.
	compact := strings.Map(func(r rune) rune {
		if r <= 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, trimmed)
	scheme := extractScheme(compact)
	switch scheme {
	case "":
		return true
	case "http", "https":
		return true
	case "data":
		lower := strings.ToLower(compact)
		for _, prefix := range []string{
			"data:image/png;", "data:image/jpeg;", "data:image/jpg;", "data:image/gif;",
			"data:image/webp;", "data:image/bmp;", "data:image/avif;",
			"data:video/", "data:audio/",
		} {
			if strings.HasPrefix(lower, prefix) {
				return true
			}
		}
		return false
	default:
		return false
	}
}

func isDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}
