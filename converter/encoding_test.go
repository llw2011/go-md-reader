package converter

import (
	"strings"
	"testing"
)

func TestDecodeTextDetectsEncodings(t *testing.T) {
	if text, enc := DecodeText([]byte("中文 abc")); enc != EncUTF8 || text != "中文 abc" {
		t.Fatalf("utf8 decode = %q/%q", text, enc)
	}

	bom := append([]byte{0xEF, 0xBB, 0xBF}, []byte("中文 BOM")...)
	if text, enc := DecodeText(bom); enc != EncUTF8BOM || text != "中文 BOM" {
		t.Fatalf("utf8-bom decode = %q/%q", text, enc)
	}

	gb, err := EncodeForSave("中文 GBK 测试", EncGB18030, "LF")
	if err != nil {
		t.Fatalf("encode gb18030 failed: %v", err)
	}
	if text, enc := DecodeText(gb); enc != EncGB18030 || text != "中文 GBK 测试" {
		t.Fatalf("gb18030 decode = %q/%q", text, enc)
	}

	le, err := EncodeForSave("Hello 中文", EncUTF16LE, "LF")
	if err != nil {
		t.Fatalf("encode utf16le failed: %v", err)
	}
	if text, enc := DecodeText(le); enc != EncUTF16LE || text != "Hello 中文" {
		t.Fatalf("utf16le decode = %q/%q", text, enc)
	}

	be, err := EncodeForSave("Hello 中文", EncUTF16BE, "LF")
	if err != nil {
		t.Fatalf("encode utf16be failed: %v", err)
	}
	if text, enc := DecodeText(be); enc != EncUTF16BE || text != "Hello 中文" {
		t.Fatalf("utf16be decode = %q/%q", text, enc)
	}
}

func TestEncodeForSaveRespectsEOLAndEncoding(t *testing.T) {
	out, err := EncodeForSave("a\nb\n", EncUTF8, "CRLF")
	if err != nil || string(out) != "a\r\nb\r\n" {
		t.Fatalf("CRLF encode = %q err=%v", string(out), err)
	}
	out, err = EncodeForSave("a\r\nb", EncUTF8, "LF")
	if err != nil || string(out) != "a\nb" {
		t.Fatalf("LF encode = %q err=%v", string(out), err)
	}
	out, err = EncodeForSave("中文", EncUTF8BOM, "LF")
	if err != nil || len(out) < 3 || out[0] != 0xEF || out[1] != 0xBB || out[2] != 0xBF {
		t.Fatalf("UTF-8 BOM encode missing BOM: %v err=%v", out, err)
	}
	if _, err := EncodeForSave("x", "shift-jis", "LF"); err == nil {
		t.Fatalf("expected unsupported encoding to fail")
	}
}

func TestDetectEOLAndNormalizeEncoding(t *testing.T) {
	if got := DetectEOL("a\r\nb"); got != "CRLF" {
		t.Fatalf("DetectEOL CRLF = %q", got)
	}
	if got := DetectEOL("a\nb"); got != "LF" {
		t.Fatalf("DetectEOL LF = %q", got)
	}
	cases := map[string]string{
		"":          EncUTF8,
		"utf8":      EncUTF8,
		"UTF-8":     EncUTF8,
		"gbk":       EncGB18030,
		"gb2312":    EncGB18030,
		"utf-8-bom": EncUTF8BOM,
		"utf16le":   EncUTF16LE,
		"utf-16be":  EncUTF16BE,
		"bogus":     "",
	}
	for in, want := range cases {
		if got := NormalizeEncoding(in); got != want {
			t.Errorf("NormalizeEncoding(%q) = %q, want %q", in, got, want)
		}
	}
	if !strings.Contains(strings.ToLower(EncGB18030), "gb") {
		t.Fatalf("unexpected gb constant")
	}
}
