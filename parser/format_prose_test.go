package parser

import (
	"strings"
	"testing"
)

func assertProseIdempotent(t *testing.T, in string) string {
	t.Helper()
	once := FormatMarkdownWithOptions(in, FormatOptions{Prose: true})
	twice := FormatMarkdownWithOptions(once, FormatOptions{Prose: true})
	if once != twice {
		t.Fatalf("Prose format not idempotent:\n--- ONCE ---\n%s\n--- TWICE ---\n%s", once, twice)
	}
	return once
}

func TestFormatProseGeneralChinesePunctuationAndSeparators(t *testing.T) {
	in := `"清晨的风很轻", 我们沿着河边散步, 顺便买了些水果, ****************下午回到家后, 他写下今天的笔记, 心情很平静!
窗外的树叶随风摇动, 远处传来几声鸟鸣...`
	want := `“清晨的风很轻”，我们沿着河边散步，顺便买了些水果。

下午回到家后，他写下今天的笔记，心情很平静！

窗外的树叶随风摇动，远处传来几声鸟鸣……
`
	got := assertProseIdempotent(t, in)
	if got != want {
		t.Fatalf("prose punctuation mismatch:\n--- GOT ---\n%s\n--- WANT ---\n%s", got, want)
	}
}

func TestFormatProseProtectsCodeLinksNumbersAndEnglish(t *testing.T) {
	in := "笔记里写\"参考 `fmt.Println(\"a,b\")` 和 https://example.com/a,b?x=1,2\" 别改代码, 价格1,000元, 圆周率3.14, 时间12:30。英文 hello, world 保持原样。"
	got := assertProseIdempotent(t, in)
	if !strings.Contains(got, "`fmt.Println(\"a,b\")`") || !strings.Contains(got, "https://example.com/a,b?x=1,2") {
		t.Fatalf("protected spans altered: %s", got)
	}
	if !strings.Contains(got, "1,000") || !strings.Contains(got, "3.14") || !strings.Contains(got, "12:30") {
		t.Fatalf("numeric/time punctuation altered: %s", got)
	}
	if !strings.Contains(got, "hello, world") {
		t.Fatalf("English comma altered: %s", got)
	}
	if !strings.Contains(got, "笔记里写“参考") || !strings.Contains(got, "”别改代码，") {
		t.Fatalf("quote pairing across code/URL failed: %s", got)
	}
}

func TestFormatProsePureEnglishParagraphsUntouched(t *testing.T) {
	in := "Hello, world. This is a \"simple\" test, and it stays unchanged!\nSecond English line."
	got := assertProseIdempotent(t, in)
	if !strings.Contains(got, `This is a "simple" test`) || !strings.Contains(got, "unchanged!") || !strings.Contains(got, "Hello, world.") {
		t.Fatalf("English-only text punctuation should remain untouched: %s", got)
	}
}

func TestFormatProseBoldItalicFourStarsNotSplit(t *testing.T) {
	in := "这是****粗斜体重点****普通正文，以及**加粗**测试。"
	got := assertProseIdempotent(t, in)
	if !strings.Contains(got, "****粗斜体重点****") || !strings.Contains(got, "**加粗**") {
		t.Fatalf("4-asterisk bold+italic syntax was broken: %s", got)
	}
}

func TestFormatProseHardWrapJoiningVsIndependentShortLines(t *testing.T) {
	// Three hard-wrapped lines of a single long sentence (each long chunk lacks sentence-final period)
	// must merge into one paragraph, while explicit blank lines and short lines stay separate.
	l1 := strings.Repeat("春天的田野里长满了嫩绿的小草，", 3)       // 42 runes, ends with comma
	l2 := strings.Repeat("远处的山坡上开满了各色的小花", 3)        // 36 runes (<40) -> boundary check on cur vs next
	l2long := strings.Repeat("远处的山坡上开满了各色的小花和野草", 3) // 45 runes, no terminal punctuation
	l3 := "最后在微风中轻轻摇曳，构成一幅温暖的画面。"
	shortA := "清晨的风很轻"
	shortB := "阳光也很暖"

	in := l1 + "\n" + l2long + "\n" + l3 + "\n" + shortA + "\n" + shortB + "\n\n独立成段的收尾句。"
	_ = l2
	got := assertProseIdempotent(t, in)

	// First three long lines merge into a single paragraph line (no newline inside).
	if !strings.Contains(got, l1+l2long+"\n\n") && !strings.Contains(got, l1+l2long) {
		t.Fatalf("hard-wrapped lines did not merge:\n%s", got)
	}
	paragraphs := strings.Split(strings.TrimSpace(got), "\n\n")
	// Expect: merged paragraph + shortA + shortB + independent final line = 4 paragraphs.
	if len(paragraphs) != 4 {
		t.Fatalf("expected 4 paragraphs, got %d:\n%q", len(paragraphs), paragraphs)
	}
	if !strings.Contains(paragraphs[1], shortA) || !strings.Contains(paragraphs[2], shortB) {
		t.Fatalf("short standalone lines were wrongly merged: %v", paragraphs)
	}
}

func TestFormatProseKeepsFencesListsHeadingsAndHR(t *testing.T) {
	in := "#标题1\n-第一项, 带点\n-第二项\n********\n```go\nx := \"a,b\"\n```\n正文`****`与分隔******后面。"
	got := assertProseIdempotent(t, in)
	want := `# 标题 1

- 第一项，带点
- 第二项

---

` + "```go\nx := \"a,b\"\n```" + `

正文 ` + "`****`" + ` 与分隔

后面。
`
	if got != want {
		t.Fatalf("prose mixed markdown mismatch:\n--- GOT ---\n%s\n--- WANT ---\n%s", got, want)
	}
}

func TestLooksLikeChineseProseThresholds(t *testing.T) {
	// Long unformatted Chinese text without Markdown structures -> auto prose.
	autoIn := strings.Repeat("这是一段普通的日常文字,用来测试自动识别能力,看看标点转换是否生效,记录生活中的小事与心情。", 4)
	if !LooksLikeChineseProse(autoIn) {
		t.Fatal("expected LooksLikeChineseProse=true for long unpunctuated Chinese text")
	}
	md := "# 标题\n\n正文使用Go语言开发,效率提升50%,编译只需要3秒,测试覆盖率高,安装包体积小,运行速度快,界面流畅美观,功能强大齐全,适合日常使用。\n\n- 项目一\n- 项目二\n\n```go\nfmt.Println(\"你好,世界\")\n```\n"
	if LooksLikeChineseProse(md) {
		t.Fatal("expected LooksLikeChineseProse=false for structured Markdown with code fences")
	}
}
