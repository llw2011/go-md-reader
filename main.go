package main

import (
	"embed"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/jchv/go-webview2"
	"go-md-reader/assoc"
	"go-md-reader/dialog"
	"go-md-reader/paths"
	"go-md-reader/server"
	"go-md-reader/tray"
	"go-md-reader/updater"
	"golang.org/x/sys/windows"
)

//go:embed assets/*
var assetsFS embed.FS

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "--apply-notepad":
			targetExe := ""
			if len(os.Args) > 2 {
				targetExe = os.Args[2]
			}
			if targetExe == "" {
				targetExe, _ = os.Executable()
			}
			if err := assoc.ApplyNotepadIFEO(targetExe); err != nil {
				os.Exit(1)
			}
			return
		case "--restore-notepad":
			if err := assoc.RestoreNotepadIFEO(); err != nil {
				os.Exit(1)
			}
			return
		}
	}

	go updater.CleanupOldBinary("")

	forceNewWindow := false
	var launch launchOptions
	filteredArgs := make([]string, 0, len(os.Args))
	filteredArgs = append(filteredArgs, os.Args[0])
	for i := 1; i < len(os.Args); i++ {
		a := os.Args[i]
		nextVal := func() string {
			if i+1 < len(os.Args) {
				i++
				return os.Args[i]
			}
			return ""
		}
		switch {
		case a == "--new-window":
			forceNewWindow = true
		case a == "--edit":
			launch.edit = true
		case a == "--new":
			launch.newTab = true
		case a == "--goto" || a == "--line":
			launch.gotoPos = nextVal()
		case strings.HasPrefix(a, "--goto="):
			launch.gotoPos = strings.TrimPrefix(a, "--goto=")
		case strings.HasPrefix(a, "--line="):
			launch.gotoPos = strings.TrimPrefix(a, "--line=")
		case a == "--find":
			launch.find = nextVal()
		case strings.HasPrefix(a, "--find="):
			launch.find = strings.TrimPrefix(a, "--find=")
		case a == "--zoom":
			launch.zoom = nextVal()
		case strings.HasPrefix(a, "--zoom="):
			launch.zoom = strings.TrimPrefix(a, "--zoom=")
		default:
			filteredArgs = append(filteredArgs, a)
		}
	}

	_, initialFile := assoc.NormalizeNotepadArgs(filteredArgs)
	if initialFile != "" {
		if abs, err := filepath.Abs(initialFile); err == nil {
			initialFile = abs
		}
	}

	mutexHandle, isPrimary := acquireSingleInstanceMutex()
	if mutexHandle != 0 {
		defer windows.CloseHandle(mutexHandle)
	}
	if !isPrimary && !forceNewWindow {
		if activateExistingInstance(initialFile, 2500*time.Millisecond) {
			return
		}
	}

	// Start internal server
	srv, err := server.New(assetsFS, initialFile)
	if err != nil {
		log.Fatalf("启动本地服务失败: %v", err)
	}
	defer srv.Close()

	go func() {
		if err := srv.Start(); err != nil {
			log.Printf("本地服务退出: %v", err)
		}
	}()

	if isPrimary {
		writeInstanceRecord(srv.Port(), srv.Nonce())
		signalInstanceReady()
		defer releaseInstanceReady()
		defer removeInstanceRecord(os.Getpid())
	}

	// Primary instance reuses a persistent WebView2 profile so Chromium's shader cache,
	// V8 code cache, font cache and cookie/local-storage stores warm up across cold starts
	// instead of being rebuilt from scratch on every launch. Extra force-new windows get
	// their own throwaway per-PID profile to avoid profile locks.
	sessionsRoot := filepath.Join(paths.DataDir(), "Sessions")
	sweepStaleSessionDirs(sessionsRoot)
	var dataPath string
	if isPrimary {
		dataPath = filepath.Join(paths.DataDir(), "WebView2Profile")
	} else {
		dataPath = filepath.Join(sessionsRoot, fmt.Sprintf("wv-%d", os.Getpid()))
		defer os.RemoveAll(dataPath)
	}

	// Initialize Windows WebView2 Window
	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		DataPath:  dataPath,
		WindowOptions: webview2.WindowOptions{
			Title:  "Go Markdown Reader",
			Width:  1280,
			Height: 820,
			IconId: 1,
			Center: true,
		},
	})

	if w == nil {
		fmt.Println("无法创建 WebView2 窗口。请确保已安装 Microsoft Edge WebView2 Runtime。")
		return
	}
	defer w.Destroy()

	installWindowChrome(uintptr(w.Window()), w, func() {
		srv.TriggerEvent("app-close-requested")
	})
	br, bg, bb := resolveThemeBackgroundRGB(srv.UITheme())
	applyStartupWindowBackground(uintptr(w.Window()), w, br, bg, bb)

	// Frontend-driven final shutdown: called after the user confirms closing (saving or
	// discarding unsaved edits) so the window close path never drops work silently.
	_ = w.Bind("__winQuitNow", func() {
		w.Dispatch(func() {
			w.Terminate()
		})
	})

	if isPrimary {
		trayMgr := tray.Start(tray.Config{
			MainHWND: uintptr(w.Window()),
			Tooltip:  "Go Markdown Reader " + updater.CurrentVersion,
			OnOpenFile: func() {
				if p, err := dialog.SelectMarkdownFile(); err == nil && p != "" {
					srv.SetCurrentFile(p)
				}
			},
			OnCheckUpdate: func() {
				srv.TriggerEvent("open-ota")
			},
			OnQuit: func() {
				srv.TriggerEvent("app-close-requested")
			},
		})
		defer trayMgr.Stop()

		srv.SetTrayHandlers(trayMgr.MinimizeToTrayEnabled, trayMgr.SetMinimizeToTray, trayMgr.RequestQuit)
		srv.SetActivateHandler(func() {
			w.Dispatch(func() {
				trayMgr.ShowMainWindow()
			})
		})
	} else {
		srv.SetTrayHandlers(func() bool { return false }, nil, func() {
			w.Dispatch(func() {
				w.Terminate()
			})
		})
	}

	if err := srv.BindWebView(w); err != nil {
		log.Printf("绑定 WebView 通信桥失败: %v", err)
	}

	// Ensure cold-launched windows (e.g. desktop associated file double-click) come straight to front.
	hwnd := uintptr(w.Window())
	w.Dispatch(func() {
		tray.ForceForegroundWindow(hwnd)
	})

	w.Navigate(srv.BootURL(launch.query()))
	w.Run()
}

// launchOptions carries CLI switches that are forwarded to the frontend via URL query.
type launchOptions struct {
	edit    bool
	newTab  bool
	gotoPos string
	find    string
	zoom    string
}

func (l launchOptions) query() string {
	vals := url.Values{}
	if l.edit {
		vals.Set("edit", "1")
	}
	if l.newTab {
		vals.Set("new", "1")
	}
	if l.gotoPos != "" {
		vals.Set("goto", l.gotoPos)
	}
	if l.find != "" {
		vals.Set("find", l.find)
	}
	if l.zoom != "" {
		vals.Set("zoom", l.zoom)
	}
	if len(vals) == 0 {
		return ""
	}
	return "?" + vals.Encode()
}

func sweepStaleSessionDirs(root string) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return
	}
	now := time.Now()
	for _, e := range entries {
		if !e.IsDir() || !strings.HasPrefix(e.Name(), "wv-") {
			continue
		}
		pid, err := strconv.Atoi(strings.TrimPrefix(e.Name(), "wv-"))
		if err != nil || pid <= 0 || pid == os.Getpid() {
			continue
		}
		if h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid)); err == nil {
			var code uint32
			stillAlive := windows.GetExitCodeProcess(h, &code) == nil && code == 259 // STILL_ACTIVE
			windows.CloseHandle(h)
			if stillAlive {
				continue
			}
		} else if info, sErr := e.Info(); sErr == nil && now.Sub(info.ModTime()) < 2*time.Minute {
			continue
		}
		_ = os.RemoveAll(filepath.Join(root, e.Name()))
	}
}
