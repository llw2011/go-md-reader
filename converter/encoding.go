package converter

import (
	"bytes"
	"fmt"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/unicode"
)

// Canonical encoding identifiers reported to the frontend and accepted on save.
const (
	EncUTF8    = "utf-8"
	EncUTF8BOM = "utf-8-bom"
	EncUTF16LE = "utf-16le"
	EncUTF16BE = "utf-16be"
	EncGB18030 = "gb18030"
)

// DecodeTextToUTF8 detects common text encodings (UTF-8 BOM, UTF-16 LE/BE BOM,
// valid UTF-8, and GB2312/GBK/GB18030) and normalizes text bytes to UTF-8.
func DecodeTextToUTF8(data []byte) string {
	text, _ := DecodeText(data)
	return text
}

// DecodeText decodes bytes to UTF-8 text and reports the detected source encoding.
func DecodeText(data []byte) (string, string) {
	if len(data) == 0 {
		return "", EncUTF8
	}

	// 1. UTF-8 BOM
	if bytes.HasPrefix(data, []byte{0xEF, 0xBB, 0xBF}) {
		rest := data[3:]
		if utf8.Valid(rest) {
			return string(rest), EncUTF8BOM
		}
		data = rest
	}

	// 2. UTF-16 LE / BE BOM
	if len(data) >= 2 && ((data[0] == 0xFF && data[1] == 0xFE) || (data[0] == 0xFE && data[1] == 0xFF)) {
		enc := EncUTF16LE
		if data[0] == 0xFE {
			enc = EncUTF16BE
		}
		dec := unicode.UTF16(unicode.LittleEndian, unicode.UseBOM).NewDecoder()
		if decoded, err := dec.Bytes(data); err == nil && utf8.Valid(decoded) {
			return string(decoded), enc
		}
	}

	// 3. Valid UTF-8 fast path
	if utf8.Valid(data) {
		return string(data), EncUTF8
	}

	// 4. Fallback for Simplified Chinese encodings (GB18030 is a superset of GB2312 and GBK).
	// Skip obvious binary payloads containing NUL bytes.
	if !bytes.ContainsRune(data, 0) {
		if decoded, err := simplifiedchinese.GB18030.NewDecoder().Bytes(data); err == nil && utf8.Valid(decoded) {
			return string(decoded), EncGB18030
		}
	}

	return string(data), EncUTF8
}

// DetectEOL reports the dominant line ending of text as "CRLF" or "LF".
func DetectEOL(text string) string {
	if strings.Contains(text, "\r\n") {
		return "CRLF"
	}
	return "LF"
}

// NormalizeEOL converts any line endings to LF, or to CRLF when eol is "CRLF".
func NormalizeEOL(text, eol string) string {
	lf := strings.ReplaceAll(text, "\r\n", "\n")
	lf = strings.ReplaceAll(lf, "\r", "\n")
	if strings.EqualFold(strings.TrimSpace(eol), "CRLF") {
		return strings.ReplaceAll(lf, "\n", "\r\n")
	}
	return lf
}

// NormalizeEncoding maps user-facing aliases to canonical encoding identifiers.
func NormalizeEncoding(encoding string) string {
	switch strings.ToLower(strings.TrimSpace(encoding)) {
	case "", "utf8", EncUTF8:
		return EncUTF8
	case "utf-8-bom", "utf8-bom", "utf-8-sig", "utf8sig":
		return EncUTF8BOM
	case "utf-16le", "utf16le", "utf-16":
		return EncUTF16LE
	case "utf-16be", "utf16be":
		return EncUTF16BE
	case "gb18030", "gbk", "gb2312", "gb-18030":
		return EncGB18030
	default:
		return ""
	}
}

// EncodeForSave converts UTF-8 text to the requested encoding and line ending for disk writes.
func EncodeForSave(text, encoding, eol string) ([]byte, error) {
	enc := NormalizeEncoding(encoding)
	if enc == "" {
		return nil, fmt.Errorf("不支持的文本编码: %s", encoding)
	}
	normalized := NormalizeEOL(text, eol)
	switch enc {
	case EncUTF8:
		return []byte(normalized), nil
	case EncUTF8BOM:
		out := make([]byte, 0, len(normalized)+3)
		out = append(out, 0xEF, 0xBB, 0xBF)
		return append(out, normalized...), nil
	case EncGB18030:
		out, err := simplifiedchinese.GB18030.NewEncoder().Bytes([]byte(normalized))
		if err != nil {
			return nil, fmt.Errorf("当前内容包含 GBK/GB18030 无法表示的字符，请改用 UTF-8 保存")
		}
		return out, nil
	case EncUTF16LE:
		return unicode.UTF16(unicode.LittleEndian, unicode.UseBOM).NewEncoder().Bytes([]byte(normalized))
	case EncUTF16BE:
		return unicode.UTF16(unicode.BigEndian, unicode.UseBOM).NewEncoder().Bytes([]byte(normalized))
	default:
		return nil, fmt.Errorf("不支持的文本编码: %s", encoding)
	}
}
