package server

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
	"syscall"
	"unsafe"
)

var (
	shell32DLL        = syscall.NewLazyDLL("shell32.dll")
	procShellExecuteW = shell32DLL.NewProc("ShellExecuteW")
)

// ValidateExternalURL validates that a URL is safe to hand off to the Windows shell
// (strictly http, https, or mailto without control characters).
func ValidateExternalURL(rawURL string) (string, error) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" || strings.ContainsAny(trimmed, "\r\n\x00") {
		return "", errors.New("无效的外部链接地址")
	}

	u, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("链接格式无效: %w", err)
	}

	scheme := strings.ToLower(u.Scheme)
	switch scheme {
	case "http", "https":
		if strings.TrimSpace(u.Host) == "" {
			return "", errors.New("HTTP(S) 链接缺少主机名")
		}
	case "mailto":
		if u.Opaque == "" && u.Path == "" {
			return "", errors.New("邮件链接格式不完整")
		}
	default:
		return "", fmt.Errorf("出于安全限制，暂不允许打开 %q 协议链接", u.Scheme)
	}

	return trimmed, nil
}

// OpenExternalURL opens a validated http/https/mailto URL in the system default handler.
func OpenExternalURL(rawURL string) error {
	clean, err := ValidateExternalURL(rawURL)
	if err != nil {
		return err
	}

	verbPtr, err := syscall.UTF16PtrFromString("open")
	if err != nil {
		return err
	}
	targetPtr, err := syscall.UTF16PtrFromString(clean)
	if err != nil {
		return err
	}

	const swShowNormal = 1
	r, _, callErr := procShellExecuteW.Call(
		0,
		uintptr(unsafe.Pointer(verbPtr)),
		uintptr(unsafe.Pointer(targetPtr)),
		0,
		0,
		swShowNormal,
	)
	if r <= 32 {
		return fmt.Errorf("打开外部链接失败 (code=%d): %w", r, callErr)
	}
	return nil
}
