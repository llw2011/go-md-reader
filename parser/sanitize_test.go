package parser

import (
	"strings"
	"testing"
)

func assertNoDangerousMarkup(t *testing.T, html string) {
	t.Helper()
	lower := strings.ToLower(html)
	forbidden := []string{
		"<script", "</script", "<iframe", "<object", "<embed", "<svg", "<math",
		"<form", "<style", "<noscript", ` onerror="`, ` onload="`, ` onclick="`,
		` ontoggle="`, ` onfocus="`, "javascript:", "vbscript:", "data:text/html",
		"srcdoc=", ` style=`, "javascript&colon;",
	}
	for _, f := range forbidden {
		if strings.Contains(lower, f) {
			t.Errorf("sanitized HTML still contains %q:\n%s", f, html)
		}
	}
}

func TestSanitizeStripsActiveContentAndEventHandlers(t *testing.T) {
	p := NewMarkdownParser()
	md := strings.Join([]string{
		"# Safe Title",
		"",
		"<script>window.__appCall(1,'doc.save',{})</script>",
		"",
		"<img src=\"x\" onerror=\"alert(1)\">",
		"",
		"<svg onload=\"alert(1)\"><script>alert(2)</script></svg>",
		"",
		"<iframe src=\"https://evil.example\"></iframe>",
		"",
		"<a href=\"javascript:alert(1)\">click</a>",
		"",
		"<a href=\"JaVaScRiPt:alert(1)\">mixed case</a>",
		"",
		"<div style=\"background:url(javascript:alert(1))\" onclick=\"alert(1)\">styled</div>",
		"",
		"<form action=\"https://evil.example\"><input type=\"text\" name=\"q\"><button>go</button></form>",
		"",
		"<object data=\"x\"></object><embed src=\"x\">",
		"",
		"<details open ontoggle=\"alert(1)\"><summary>s</summary>body</details>",
		"",
		"<math><mtext><script>alert(1)</script></mtext></math>",
		"",
		"<img src=\"data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==\">",
		"",
		"<img src=\"data:image/svg+xml;base64,PHN2Zz4=\">",
		"",
		"<video poster=\"javascript:alert(1)\" src=\"javascript:alert(2)\"></video>",
		"",
		"<a id=\"__appCall\" href=\"#x\">clobber</a>",
		"",
		"<!-- <script>alert(1)</script> -->",
		"",
		"<style>body{background:url(javascript:alert(1))}</style>",
		"",
		"<noscript><img src=x onerror=alert(1)></noscript>",
		"",
		"<input type=\"text\" value=\"x\">",
		"",
		"<meta http-equiv=\"refresh\" content=\"0;url=javascript:alert(1)\">",
		"<base href=\"https://evil.example/\">",
		"<link rel=\"stylesheet\" href=\"https://evil.example/x.css\">",
	}, "\n")

	res, err := p.Parse([]byte(md))
	if err != nil {
		t.Fatalf("Parse failed: %v", err)
	}
	assertNoDangerousMarkup(t, res.HTML)
	if !strings.Contains(res.HTML, "Safe Title") || !strings.Contains(res.HTML, "click") {
		t.Fatalf("expected safe text content to survive, got:\n%s", res.HTML)
	}
	if strings.Contains(res.HTML, "id=\"__appCall\"") {
		t.Fatalf("expected window-global-colliding id to be stripped, got:\n%s", res.HTML)
	}
	if !strings.Contains(res.HTML, "disabled=\"\"") || !strings.Contains(res.HTML, "type=\"checkbox\"") {
		// No checkbox in this document; verify the non-checkbox input is gone instead.
		if strings.Contains(res.HTML, "type=\"text\"") {
			t.Fatalf("expected text input to be dropped, got:\n%s", res.HTML)
		}
	}
}

func TestSanitizeKeepsSafeMarkdownFeatures(t *testing.T) {
	p := NewMarkdownParser()
	md := strings.Join([]string{
		"# 文档标题",
		"",
		"- [x] done item",
		"- [ ] open item",
		"",
		"| A | B |",
		"| - | - |",
		"| 1 | 2 |",
		"",
		"[safe link](https://example.com/a?b=1)",
		"[anchor](#section)",
		"[local](docs/other.md)",
		"[mail](mailto:a@example.com)",
		"",
		"![pic](assets/pic.png)",
		"![remote](https://example.com/p.png)",
		"",
		"```mermaid",
		"graph TD; A-->B;",
		"```",
		"",
		"```go",
		"package main",
		"```",
		"",
		"Inline $x^2$ math and a footnote[^1].",
		"",
		"[^1]: note text",
		"",
		"<details open><summary>more</summary><div class=\"ok\">inside</div></details>",
		"",
		"<video src=\"assets/v.mp4\" controls></video>",
	}, "\n")

	res, err := p.Parse([]byte(md))
	if err != nil {
		t.Fatalf("Parse failed: %v", err)
	}
	checks := []string{
		`<h1 id=`, // heading survives with anchor id
		`type="checkbox"`,
		`<table`,
		`href="https://example.com/a?b=1"`,
		`href="#section"`,
		`href="docs/other.md"`,
		`href="mailto:a@example.com"`,
		`src="/media/assets/pic.png"`,
		`src="https://example.com/p.png"`,
		`language-mermaid`,
		`<pre class="chroma">`,
		`<details open="">`,
		`<summary>more</summary>`,
		`<video src="assets/v.mp4" controls="">`,
		`footnotes`,
		`class="math`,
		`id="fn:1"`,
		`id="fnref:1"`,
	}
	for _, want := range checks {
		if !strings.Contains(res.HTML, want) {
			t.Errorf("expected %q to survive sanitization, got:\n%s", want, res.HTML)
		}
	}
	if strings.Contains(res.HTML, " onerror") || strings.Contains(res.HTML, " onclick") {
		t.Errorf("unexpected event handler in sanitized output:\n%s", res.HTML)
	}
}

func TestSanitizeFrontmatterScriptPayload(t *testing.T) {
	p := NewMarkdownParser()
	md := "---\ntitle: \"x\"\nnote: <img src=x onerror=alert(1)>\n---\n\nBody\n"
	res, err := p.Parse([]byte(md))
	if err != nil {
		t.Fatalf("Parse failed: %v", err)
	}
	assertNoDangerousMarkup(t, res.HTML)
	if !strings.Contains(res.HTML, "doc-frontmatter") {
		t.Fatalf("expected frontmatter card, got:\n%s", res.HTML)
	}
}

func TestSanitizeHTMLHandlesMalformedInput(t *testing.T) {
	inputs := []string{
		"<div><p>unclosed",
		"<<<>>>",
		"<img src=x onerror=alert(1)//",
		"<a href=\"javascript:alert(1)\" onclick=\"x\">t",
		"\x00<script>alert(1)</script>",
		"<svg><desc><![CDATA[</desc><script>alert(1)</script>]]></svg>",
	}
	for _, in := range inputs {
		out := sanitizeHTML(in)
		assertNoDangerousMarkup(t, out)
	}
}

func TestSanitizeURLRules(t *testing.T) {
	badHref := []string{
		"javascript:alert(1)", "JAVASCRIPT:alert(1)", "java\tscript:alert(1)",
		"data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)", "file:///C:/Windows/win.ini",
		"blob:https://x/y", "  javascript:alert(1)",
	}
	for _, h := range badHref {
		if isSafeHref(h) {
			t.Errorf("isSafeHref(%q) = true, want false", h)
		}
	}
	goodHref := []string{"https://a.example/x", "http://a.example", "mailto:a@b.c", "#top", "docs/a.md", "./a.md", "//cdn.example/x"}
	for _, h := range goodHref {
		if !isSafeHref(h) {
			t.Errorf("isSafeHref(%q) = false, want true", h)
		}
	}
	badSrc := []string{"javascript:alert(1)", "data:text/html;base64,AAAA", "data:image/svg+xml;base64,AAAA", "file:///C:/a.png"}
	for _, s := range badSrc {
		if isSafeMediaURL(s) {
			t.Errorf("isSafeMediaURL(%q) = true, want false", s)
		}
	}
	goodSrc := []string{"/media/a.png", "media/a.png", "https://a.example/a.png", "data:image/png;base64,AAAA"}
	for _, s := range goodSrc {
		if !isSafeMediaURL(s) {
			t.Errorf("isSafeMediaURL(%q) = false, want true", s)
		}
	}
}
