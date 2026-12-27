package parser

import (
	"strings"
	"testing"
)

func TestCleanOptionsHTMLAndBrokenTags(t *testing.T) {
	in := "    清晨的风很轻，<u></u>我们沿着河边散步。<br>明天见。\n" +
		"    他们全国<span>各</span>地<a href=\"https://example.com/x.html\" target=\"_blank\">发</a>生的小事。\n" +
		"    标签碎片陪<q>.</q>晚<bdo>.42xy?</bdo>散步<mark>?</mark>，<df</dfn>测试bbr>.88cd?</abbr>结束>..</a>。\n" +
		"    电影《测试》 href='/article/123.htm'>《笔记》与二十 5a1f.\" >四小时值守。\n"
	opts := FormatOptions{StripHTML: true, CleanNoise: true, StripIndent: true}
	got := FormatMarkdownWithOptions(in, opts)

	for _, bad := range []string{"<small", "<u>", "<br", "<a ", "href", "</", "bbr>", "</dfn>", "42xy", "88cd", "??"} {
		if strings.Contains(got, bad) {
			t.Fatalf("expected %q to be removed, got:\n%s", bad, got)
		}
	}
	for _, want := range []string{"清晨的风很轻，我们沿着河边散步。", "明天见。", "发生的小事", "标签碎片陪晚散步，测试结束。", "电影《测试》《笔记》与二十四小时值守。"} {
		if !strings.Contains(got, want) {
			t.Fatalf("expected %q in cleaned output, got:\n%s", want, got)
		}
	}
	if again := FormatMarkdownWithOptions(got, opts); again != got {
		t.Fatalf("clean+format not idempotent:\n%s\n---\n%s", got, again)
	}
}

func TestCleanOptionsHTMLKeepsSmallSentenceText(t *testing.T) {
	in := "    <small>你们有两个任务：</small>\n\n    <small>1．完成日常检查；</small>\n"
	got := FormatMarkdownWithOptions(in, FormatOptions{Prose: true, StripHTML: true, StripIndent: true})
	if strings.Contains(got, "<") || strings.HasPrefix(got, "    ") {
		t.Fatalf("unexpected HTML tags or leading indent:\n%s", got)
	}
	if !strings.Contains(got, "你们有两个任务：") || !strings.Contains(got, "1．完成日常检查；") {
		t.Fatalf("small text content lost:\n%s", got)
	}
}

func TestCleanNoiseSiteBannerAndDomainFragments(t *testing.T) {
	in := "示例书库《www.example.com》\n\n" +
		"    他选择了稳妥的方案。示例书库《www.example.com》\n\n" +
		"    如今只剩.42xy?下一块招牌，问题.77ab?也随之浮现。\n" +
		"    全角碎片.４２ｘｙ?也能识别，但版本号 1.2.3 与金额 3.14 元保留。\n"
	got := FormatMarkdownWithOptions(in, FormatOptions{Prose: true, CleanNoise: true, StripIndent: true})
	if strings.Contains(got, "示例书库") || strings.Contains(got, "example") {
		t.Fatalf("banner not removed:\n%s", got)
	}
	if !strings.Contains(got, "他选择了稳妥的方案。") || strings.Contains(got, "42xy") || strings.Contains(got, "77ab") || strings.Contains(got, "ｘｙ") {
		t.Fatalf("domain fragments or sentence boundary handled wrong:\n%s", got)
	}
	for _, keep := range []string{"如今只剩下一块招牌", "问题也随之浮现", "全角碎片也能识别", "1.2.3", "3.14"} {
		if !strings.Contains(got, keep) {
			t.Fatalf("expected %q preserved, got:\n%s", keep, got)
		}
	}
}

func TestCleanStripLinksAndCodeProtection(t *testing.T) {
	in := "参考 https://example.com/a?b=1 或 www.example.org 阅读，链接 [说明](https://example.com/doc) 保留文字。\n" +
		"代码 `https://example.com/keep` 与围栏内链接不删：\n```bash\ncurl https://example.com/raw\n```\n"
	got := FormatMarkdownWithOptions(in, FormatOptions{StripLinks: true, CleanNoise: true})
	if !strings.Contains(got, "参考 或 阅读，链接 说明 保留文字。") {
		t.Fatalf("unexpected link stripped text:\n%s", got)
	}
	if !strings.Contains(got, "`https://example.com/keep`") || !strings.Contains(got, "curl https://example.com/raw") {
		t.Fatalf("code URLs must be preserved:\n%s", got)
	}
}

func TestCleanCustomInlineAndLineRules(t *testing.T) {
	in := "第一行普通文字\n" +
		"中间插入垃圾词继续正文\n" +
		"广告编号 8899 请忽略\n" +
		"---\n" +
		"frontmatter: 垃圾词\n" +
		"---\n" +
		"```\n垃圾词在代码块中保留\n```\n"
	// Note: frontmatter only triggers at document start, so test frontmatter separately below.
	opts := FormatOptions{
		CustomInline: []string{"垃圾词", `/广告编号 \d+/`},
		CustomLines:  []string{"广告编号.*忽略"},
	}
	_ = in
	frontAndCode := "---\nfrontmatter: 垃圾词\n---\n第一行普通文字\n中间插入垃圾词继续正文\n广告编号 8899 请忽略\n```\n垃圾词在代码块中保留\n```\n"
	got := FormatMarkdownWithOptions(frontAndCode, opts)
	if strings.Contains(got, "广告编号 8899") {
		t.Fatalf("regex inline or line rule failed:\n%s", got)
	}
	if !strings.Contains(got, "中间插入继续正文") {
		t.Fatalf("literal inline rule failed:\n%s", got)
	}
	if !strings.Contains(got, "frontmatter: 垃圾词") {
		t.Fatalf("frontmatter should be preserved verbatim:\n%s", got)
	}
	if !strings.Contains(got, "垃圾词在代码块中保留") {
		t.Fatalf("fenced code block must not be cleaned:\n%s", got)
	}

	// Invalid regex /(/ falls back to literal "(" matching.
	got4 := FormatMarkdownWithOptions("含 (x) 保留", FormatOptions{CustomInline: []string{"/(/"}})
	if strings.Contains(got4, "(") || !strings.Contains(got4, "x") {
		t.Fatalf("invalid regex literal fallback failed: %q", got4)
	}
}

func TestCleanCustomLineRulesDropWholeLine(t *testing.T) {
	in := "正文第一句。\n欢迎关注示例公众号，每日更新。\n正文第二句。\n"
	got := FormatMarkdownWithOptions(in, FormatOptions{Prose: true, CustomLines: []string{"公众号"}})
	if strings.Contains(got, "欢迎关注") || !strings.Contains(got, "正文第一句。") || !strings.Contains(got, "正文第二句。") {
		t.Fatalf("custom line rule failed:\n%s", got)
	}
}
