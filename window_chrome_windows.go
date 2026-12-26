package main

import (
	"fmt"
	"reflect"
	"sync"
	"syscall"
	"unsafe"

	"github.com/jchv/go-webview2"
	"github.com/jchv/go-webview2/pkg/edge"
	"golang.org/x/sys/windows/registry"
)

const (
	winGwlWndProc               = -4
	winWmSize                   = 0x0005
	winSizeRestored             = 0
	winSizeMaximized            = 2
	winWmGetMinMaxInfo          = 0x0024
	winWmClose                  = 0x0010
	winWmNcCalcSize             = 0x0083
	winWmNcActivate             = 0x0086
	winWmNclButtonDown          = 0x00A1
	winHtCaption                = 2
	winHtLeft                   = 10
	winHtBottomRight            = 17
	winSwMaximize               = 3
	winSwMinimize               = 6
	winSwRestore                = 9
	winSwpNoSize                = 0x0001
	winSwpNoMove                = 0x0002
	winSwpNoZOrder              = 0x0004
	winSwpFrameChanged          = 0x0020
	winMonitorDefaultToNearest  = 0x00000002
	dwmwaUseImmersiveDarkMode   = 20
	dwmwaWindowCornerPreference = 33
	dwmwcpRound                 = 2
	minWindowTrackWidth         = 720
	minWindowTrackHeight        = 460
)

var (
	chromeUser32                 = syscall.NewLazyDLL("user32.dll")
	chromeDwmapi                 = syscall.NewLazyDLL("dwmapi.dll")
	winSetWindowLongPtrW         = chromeUser32.NewProc("SetWindowLongPtrW")
	winCallWindowProcW           = chromeUser32.NewProc("CallWindowProcW")
	winDefWindowProcW            = chromeUser32.NewProc("DefWindowProcW")
	winSetWindowPos              = chromeUser32.NewProc("SetWindowPos")
	winShowWindow                = chromeUser32.NewProc("ShowWindow")
	winIsZoomed                  = chromeUser32.NewProc("IsZoomed")
	winMonitorFromWindow         = chromeUser32.NewProc("MonitorFromWindow")
	winGetMonitorInfoW           = chromeUser32.NewProc("GetMonitorInfoW")
	winReleaseCapture            = chromeUser32.NewProc("ReleaseCapture")
	winSendMessageW              = chromeUser32.NewProc("SendMessageW")
	winPostMessageW              = chromeUser32.NewProc("PostMessageW")
	dwmSetWindowAttribute        = chromeDwmapi.NewProc("DwmSetWindowAttribute")
	dwmExtendFrameIntoClientArea = chromeDwmapi.NewProc("DwmExtendFrameIntoClientArea")
)

type winRect struct {
	Left   int32
	Top    int32
	Right  int32
	Bottom int32
}

type winPoint struct {
	X int32
	Y int32
}

type winMinMaxInfo struct {
	PtReserved     winPoint
	PtMaxSize      winPoint
	PtMaxPosition  winPoint
	PtMinTrackSize winPoint
	PtMaxTrackSize winPoint
}

type winMonitorInfo struct {
	CbSize    uint32
	RcMonitor winRect
	RcWork    winRect
	DwFlags   uint32
}

type winNcCalcSizeParams struct {
	Rgrc  [3]winRect
	Lppos uintptr
}

type dwmMargins struct {
	CxLeftWidth    int32
	CxRightWidth   int32
	CyTopHeight    int32
	CyBottomHeight int32
}

type chromeState struct {
	origWndProc   uintptr
	lastMaximized bool
	onMaxChanged  func(bool)
	onCloseReq    func()
}

var (
	chromeMu      sync.RWMutex
	chromeStates  = map[uintptr]*chromeState{}
	chromeHookPtr = syscall.NewCallback(chromeWndProc)
)

func clampMaximizedRect(work, monitor winRect) winRect {
	if work == monitor && work.Bottom > work.Top+1 {
		work.Bottom--
	}
	return work
}

func isValidResizeHitTest(dir int) bool {
	return dir >= winHtLeft && dir <= winHtBottomRight
}

func installWindowChrome(hwnd uintptr, w webview2.WebView, onCloseRequest func()) {
	if hwnd == 0 || w == nil {
		return
	}

	idx := int32(winGwlWndProc)
	orig, _, _ := winSetWindowLongPtrW.Call(hwnd, uintptr(idx), chromeHookPtr)

	zoomed, _, _ := winIsZoomed.Call(hwnd)
	state := &chromeState{
		origWndProc:   orig,
		lastMaximized: zoomed != 0,
		onCloseReq:    onCloseRequest,
		onMaxChanged: func(max bool) {
			js := "if (window.__syncWindowMaximized) window.__syncWindowMaximized(false);"
			if max {
				js = "if (window.__syncWindowMaximized) window.__syncWindowMaximized(true);"
			}
			w.Dispatch(func() {
				w.Eval(js)
			})
		},
	}

	chromeMu.Lock()
	chromeStates[hwnd] = state
	chromeMu.Unlock()

	corner := uint32(dwmwcpRound)
	_, _, _ = dwmSetWindowAttribute.Call(hwnd, dwmwaWindowCornerPreference, uintptr(unsafe.Pointer(&corner)), 4)

	margins := dwmMargins{CyTopHeight: 1}
	_, _, _ = dwmExtendFrameIntoClientArea.Call(hwnd, uintptr(unsafe.Pointer(&margins)))

	_, _, _ = winSetWindowPos.Call(
		hwnd, 0, 0, 0, 0, 0,
		winSwpNoMove|winSwpNoSize|winSwpNoZOrder|winSwpFrameChanged,
	)

	bindWindowControls(w, hwnd)
}

func bindWindowControls(w webview2.WebView, hwnd uintptr) {
	_ = w.Bind("__winMinimize", func() {
		_, _, _ = winShowWindow.Call(hwnd, winSwMinimize)
	})

	_ = w.Bind("__winToggleMaximize", func() bool {
		zoomed, _, _ := winIsZoomed.Call(hwnd)
		if zoomed != 0 {
			_, _, _ = winShowWindow.Call(hwnd, winSwRestore)
			return false
		}
		_, _, _ = winShowWindow.Call(hwnd, winSwMaximize)
		return true
	})

	_ = w.Bind("__winIsMaximized", func() bool {
		zoomed, _, _ := winIsZoomed.Call(hwnd)
		return zoomed != 0
	})

	_ = w.Bind("__winClose", func() {
		_, _, _ = winPostMessageW.Call(hwnd, winWmClose, 0, 0)
	})

	_ = w.Bind("__winStartDrag", func() {
		_, _, _ = winReleaseCapture.Call()
		_, _, _ = winSendMessageW.Call(hwnd, winWmNclButtonDown, winHtCaption, 0)
	})

	_ = w.Bind("__winStartResize", func(dir int) {
		if !isValidResizeHitTest(dir) {
			return
		}
		_, _, _ = winReleaseCapture.Call()
		_, _, _ = winSendMessageW.Call(hwnd, winWmNclButtonDown, uintptr(dir), 0)
	})

	_ = w.Bind("__winSetThemeDark", func(dark bool) {
		var val uint32
		if dark {
			val = 1
		}
		_, _, _ = dwmSetWindowAttribute.Call(hwnd, dwmwaUseImmersiveDarkMode, uintptr(unsafe.Pointer(&val)), 4)
	})
}

func chromeWndProc(hwnd uintptr, msg uint32, wParam, lParam uintptr) uintptr {
	chromeMu.RLock()
	st := chromeStates[hwnd]
	chromeMu.RUnlock()

	if st == nil {
		ret, _, _ := winDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
		return ret
	}

	switch msg {
	case winWmClose:
		// Route window close through the frontend so unsaved edits can be confirmed first;
		// the frontend calls __winQuitNow() to terminate once the user decides.
		if st.onCloseReq != nil {
			st.onCloseReq()
			return 0
		}

	case winWmNcCalcSize:
		if wParam != 0 && lParam != 0 {
			zoomed, _, _ := winIsZoomed.Call(hwnd)
			if zoomed != 0 {
				hMon, _, _ := winMonitorFromWindow.Call(hwnd, winMonitorDefaultToNearest)
				if hMon != 0 {
					var mi winMonitorInfo
					mi.CbSize = uint32(unsafe.Sizeof(mi))
					ok, _, _ := winGetMonitorInfoW.Call(hMon, uintptr(unsafe.Pointer(&mi)))
					if ok != 0 {
						p := (*winNcCalcSizeParams)(*(*unsafe.Pointer)(unsafe.Pointer(&lParam)))
						p.Rgrc[0] = clampMaximizedRect(mi.RcWork, mi.RcMonitor)
					}
				}
			}
			return 0
		}

	case winWmNcActivate:
		return 1

	case winWmGetMinMaxInfo:
		var ret uintptr
		if st.origWndProc != 0 {
			ret, _, _ = winCallWindowProcW.Call(st.origWndProc, hwnd, uintptr(msg), wParam, lParam)
		}
		if lParam != 0 {
			mmi := (*winMinMaxInfo)(*(*unsafe.Pointer)(unsafe.Pointer(&lParam)))
			if mmi.PtMinTrackSize.X < minWindowTrackWidth {
				mmi.PtMinTrackSize.X = minWindowTrackWidth
			}
			if mmi.PtMinTrackSize.Y < minWindowTrackHeight {
				mmi.PtMinTrackSize.Y = minWindowTrackHeight
			}
		}
		return ret

	case winWmSize:
		if wParam == winSizeMaximized || wParam == winSizeRestored {
			isMax := wParam == winSizeMaximized
			if isMax != st.lastMaximized {
				st.lastMaximized = isMax
				if st.onMaxChanged != nil {
					st.onMaxChanged(isMax)
				}
			}
		}
	}

	if st.origWndProc != 0 {
		ret, _, _ := winCallWindowProcW.Call(st.origWndProc, hwnd, uintptr(msg), wParam, lParam)
		return ret
	}
	ret, _, _ := winDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
	return ret
}

// --- Cold-start background pre-seeding (eliminates the white flash before CSS/JS run) ---

var (
	gdipDLL             = syscall.NewLazyDLL("gdi32.dll")
	winCreateSolidBrush = gdipDLL.NewProc("CreateSolidBrush")
	winSetClassLongPtrW = chromeUser32.NewProc("SetClassLongPtrW")
	winRedrawWindow     = chromeUser32.NewProc("RedrawWindow")
)

const (
	gclpHbrBackground = 0xFFFFFFF6 // (-10) as uint32 for Win32 int index
	rdwInvalidate     = 0x0001
	rdwErase          = 0x0004
	rdwFrame          = 0x1000
)

// themeBackgroundRGB maps a theme id to its --bg-color hex used by theme.css.
func themeBackgroundRGB(theme string, systemDark bool) (uint8, uint8, uint8) {
	switch theme {
	case "sepia":
		return 0xfb, 0xf7, 0xee
	case "forest":
		return 0xf2, 0xf8, 0xf4
	case "dark":
		return 0x11, 0x12, 0x14
	case "nord":
		return 0x24, 0x29, 0x33
	case "system":
		if systemDark {
			return 0x11, 0x12, 0x14
		}
		return 0xff, 0xff, 0xff
	default:
		return 0xff, 0xff, 0xff
	}
}

func resolveThemeBackgroundRGB(theme string) (uint8, uint8, uint8) {
	return themeBackgroundRGB(theme, isWindowsAppDarkMode())
}

func isWindowsAppDarkMode() bool {
	k, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer k.Close()
	v, _, err := k.GetIntegerValue("AppsUseLightTheme")
	if err != nil {
		return false
	}
	return v == 0
}

// applyStartupWindowBackground pre-tints both the native window brush and WebView2's
// controller DefaultBackgroundColor so no pure-white frame can flash on cold launch.
func applyStartupWindowBackground(hwnd uintptr, w webview2.WebView, r, g, b uint8) {
	if hwnd != 0 {
		colorref := uint32(r) | (uint32(g) << 8) | (uint32(b) << 16)
		brush, _, _ := winCreateSolidBrush.Call(uintptr(colorref))
		if brush != 0 {
			winSetClassLongPtrW.Call(hwnd, uintptr(gclpHbrBackground), brush)
		}
		winRedrawWindow.Call(hwnd, 0, 0, rdwInvalidate|rdwErase|rdwFrame)
	}
	setWebViewDefaultBackground(w, r, g, b)
}

type controllerGetter interface {
	GetController() *edge.ICoreWebView2Controller
}

func setWebViewDefaultBackground(w webview2.WebView, r, g, b uint8) (err error) {
	defer func() {
		if recover() != nil {
			err = fmt.Errorf("background pre-seed unavailable")
		}
	}()
	if w == nil {
		return fmt.Errorf("nil webview")
	}
	// go-webview2 keeps the *edge.Chromium in an unexported interface field `browser`.
	v := reflect.ValueOf(w)
	if v.Kind() != reflect.Pointer || v.IsNil() {
		return fmt.Errorf("unexpected webview type")
	}
	f := v.Elem().FieldByName("browser")
	if !f.IsValid() || !f.CanAddr() {
		return fmt.Errorf("browser field missing")
	}
	browserVal := reflect.NewAt(f.Type(), unsafe.Pointer(f.UnsafeAddr())).Elem().Interface()
	cg, ok := browserVal.(controllerGetter)
	if !ok {
		return fmt.Errorf("browser has no GetController")
	}
	ctrl := cg.GetController()
	if ctrl == nil {
		return fmt.Errorf("nil controller")
	}
	ctrl2 := ctrl.GetICoreWebView2Controller2()
	if ctrl2 == nil {
		return fmt.Errorf("controller2 unavailable")
	}
	return ctrl2.PutDefaultBackgroundColor(edge.COREWEBVIEW2_COLOR{A: 0xff, R: r, G: g, B: b})
}
