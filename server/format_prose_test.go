package server

import (
	"context"
	"encoding/json"
	"go-md-reader/parser"
	"strings"
	"testing"
)

func TestFormatRPCTxtFilenameEnablesProse(t *testing.T) {
	srv := newTestServer(t, "")
	rawContent := `"清晨的风很轻", 我们沿着河边散步, 顺便买了些水果, ****************下午回到家后, 他写下今天的笔记, 心情很平静!`
	raw, _ := json.Marshal(ContentRequest{Content: rawContent, Filename: "123456.txt"})
	res, err := srv.HandleRPC(context.Background(), "doc.format", raw)
	if err != nil {
		t.Fatalf("doc.format failed: %v", err)
	}
	resp := res.(FormatResponse)
	if !resp.OK || !resp.Changed {
		t.Fatalf("expected formatted txt to change: %+v", resp)
	}
	if !strings.Contains(resp.Content, "“清晨的风很轻”，") || strings.Contains(resp.Content, "****************") {
		t.Fatalf("expected Chinese quotes and paragraph split, got:/n%s", resp.Content)
	}
	if !strings.Contains(resp.HTML, "<p data-sl=") {
		t.Fatalf("expected paragraph HTML tags in preview, got: %s", resp.HTML)
	}
}

func TestFormatRPCPlainShortMarkdownKeepsHalfwidth(t *testing.T) {
	srv := newTestServer(t, "")
	raw, _ := json.Marshal(ContentRequest{Content: "测试Go,半角逗号保留", Filename: "note.md"})
	res, err := srv.HandleRPC(context.Background(), "doc.format", raw)
	if err != nil {
		t.Fatal(err)
	}
	resp := res.(FormatResponse)
	if resp.Content != "测试 Go,半角逗号保留\n" {
		t.Fatalf("unexpected non-prose short markdown formatting: %q", resp.Content)
	}
}

func TestFormatRPCExplicitOptionsCleanTxt(t *testing.T) {
	srv := newTestServer(t, "")
	rawContent := "    <small>清晨的风很轻，</small>我们散步。<u></u>详见 https://example.com/a\n    下一行参考链接<mark>.</mark>结束。\n"
	opts := parser.FormatOptions{Prose: true, StripHTML: true, StripLinks: true, CleanNoise: true, StripIndent: true}
	raw, _ := json.Marshal(FormatRequest{Content: rawContent, Filename: "novel.txt", Options: &opts})
	res, err := srv.HandleRPC(context.Background(), "doc.format", raw)
	if err != nil {
		t.Fatal(err)
	}
	resp := res.(FormatResponse)
	if !resp.OK || !strings.Contains(resp.Content, "清晨的风很轻，我们散步。详见") {
		t.Fatalf("unexpected cleaned content: %q", resp.Content)
	}
	if strings.Contains(resp.HTML, "<pre") || strings.Contains(resp.HTML, "<small") {
		t.Fatalf("expected no <pre> or <small> in cleaned preview HTML, got: %s", resp.HTML)
	}
}

func TestFormatRPCExplicitOptionsDisableProseOnTxt(t *testing.T) {
	srv := newTestServer(t, "")
	opts := parser.FormatOptions{Prose: false}
	raw, _ := json.Marshal(FormatRequest{Content: "中文,半角保留!", Filename: "a.txt", Options: &opts})
	res, err := srv.HandleRPC(context.Background(), "doc.format", raw)
	if err != nil {
		t.Fatal(err)
	}
	resp := res.(FormatResponse)
	if strings.Contains(resp.Content, "，") {
		t.Fatalf("explicit Prose=false must override .txt default: %q", resp.Content)
	}
}
