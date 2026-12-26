package server

import (
	"crypto/rand"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"go-md-reader/addons"
	"go-md-reader/parser"
	"go-md-reader/updater"
)

// Server hosts a minimal read-only HTTP server scoped to an unguessable per-launch URL nonce
// (for WebView2 HTML/CSS/JS assets, relative local Markdown images, and single-instance wakeup)
// alongside the strongly-typed application state driven via WebView2 native bindings.
type Server struct {
	assetsFS        embed.FS
	parser          *parser.MarkdownParser
	updater         *updater.Manager
	addons          *addons.Manager
	uiPrefs         *uiPrefsStore
	drafts          *draftStore
	session         *sessionStore
	history         *historyStore
	workspaceRoot   string
	mu              sync.RWMutex
	currentFilePath string
	currentDir      string
	isMemoryOnly    bool
	memoryContent   []byte
	memoryFileName  string
	lastModTime     time.Time
	fileSize        int64
	docSeq          uint64
	getMinToTray    func() bool
	setMinToTray    func(bool)
	onQuit          func()
	onActivate      func()
	eventSink       func(string, interface{})
	lastCheckRes    *updater.CheckResult
	stagedUpdate    *updater.StagedUpdate
	applyStarted    bool
	nonce           string
	listener        net.Listener
	port            int
	watcher         fileWatcher
}

// New creates a new Server instance bound to an ephemeral loopback port.
func New(assets embed.FS, initialFile string) (*Server, error) {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	nonce := hex.EncodeToString(b)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("failed to bind local port: %w", err)
	}

	port := ln.Addr().(*net.TCPAddr).Port

	s := &Server{
		assetsFS: assets,
		parser:   parser.NewMarkdownParserWithMediaPrefix("media/"),
		updater:  updater.NewManager(""),
		addons:   addons.NewManager("", "", nil),
		uiPrefs:  newUIPrefsStore(""),
		drafts:   newDraftStore(""),
		session:  newSessionStore(""),
		history:  newHistoryStore(""),
		nonce:    nonce,
		listener: ln,
		port:     port,
	}

	s.initWatcher()
	if wd := s.uiPrefs.get().WorkspaceDir; wd != "" {
		if info, err := os.Stat(wd); err == nil && info.IsDir() {
			s.workspaceRoot = wd
		}
	}
	if initialFile != "" {
		s.SetCurrentFile(initialFile)
	}

	go s.watchLoop()

	return s, nil
}

// URL returns the WebView2 entry URL scoped under the per-launch nonce prefix.
func (s *Server) URL() string {
	return fmt.Sprintf("http://127.0.0.1:%d/%s/", s.port, s.nonce)
}

// UITheme returns the persisted UI theme id (used to pre-tint the native WebView2 surface).
func (s *Server) UITheme() string {
	return validBootTheme(s.uiPrefs.get().Theme)
}

// BootURL returns the entry URL carrying initial theme and sidebar hints so the very
// first painted frame matches the saved appearance before any RPC round-trip runs.
func (s *Server) BootURL(extraQuery string) string {
	vals := url.Values{}
	for k, list := range parseRawQuery(extraQuery) {
		for _, v := range list {
			vals.Add(k, v)
		}
	}
	prefs := s.uiPrefs.get()
	theme := validBootTheme(prefs.Theme)
	vals.Set("theme", theme)
	if prefs.SidebarHidden {
		vals.Set("sb", "1")
	}
	q := vals.Encode()
	if q == "" {
		return s.URL()
	}
	return s.URL() + "?" + q
}

func parseRawQuery(raw string) map[string][]string {
	v, err := url.ParseQuery(raw)
	if err != nil {
		return map[string][]string{}
	}
	return v
}

func validBootTheme(theme string) string {
	switch theme {
	case "light", "sepia", "forest", "dark", "nord", "system":
		return theme
	default:
		return "light"
	}
}

// Nonce returns the per-launch unguessable URL prefix isolating local assets and wakeup.
func (s *Server) Nonce() string {
	return s.nonce
}

// Port returns the bound local TCP port.
func (s *Server) Port() int {
	return s.port
}

// Start begins serving read-only assets, local media, and single-instance wakeup requests.
func (s *Server) Start() error {
	return http.Serve(s.listener, s.buildMux())
}

// SetTrayHandlers connects system tray callbacks to RPC handlers and OTA restart lifecycle.
func (s *Server) SetTrayHandlers(getMin func() bool, setMin func(bool), onQuit func()) {
	s.mu.Lock()
	s.getMinToTray = getMin
	s.setMinToTray = setMin
	s.onQuit = onQuit
	s.mu.Unlock()
}

// SetActivateHandler registers the callback invoked when another instance forwards a file/focus request.
func (s *Server) SetActivateHandler(onActivate func()) {
	s.mu.Lock()
	s.onActivate = onActivate
	s.mu.Unlock()
}

// SetEventSink registers the push callback used to notify WebView2 of events and optional JSON payloads.
func (s *Server) SetEventSink(fn func(event string, data interface{})) {
	s.mu.Lock()
	s.eventSink = fn
	s.mu.Unlock()
}

// TriggerEvent delivers a push notification (e.g., "reload", "open-doc", "open-ota", "ota-progress") to WebView2.
func (s *Server) TriggerEvent(event string, data ...interface{}) {
	s.mu.RLock()
	sink := s.eventSink
	s.mu.RUnlock()
	if sink == nil {
		return
	}
	var payload interface{}
	if len(data) > 0 {
		payload = data[0]
	}
	sink(event, payload)
}

// SetCurrentFile updates the active document file from disk and notifies the UI.
func (s *Server) SetCurrentFile(path string) {
	s.setCurrentFile(path, true)
}

// ClearCurrentFile clears the active document back to the empty welcome state.
func (s *Server) ClearCurrentFile() {
	s.mu.Lock()
	s.isMemoryOnly = false
	s.currentFilePath = ""
	s.currentDir = ""
	s.memoryContent = nil
	s.memoryFileName = ""
	s.docSeq++
	s.mu.Unlock()
	s.notifyWatcher()
}

func (s *Server) setCurrentFile(path string, notify bool) {
	absPath, err := filepath.Abs(path)
	if err != nil {
		absPath = path
	}

	s.mu.Lock()
	s.isMemoryOnly = false
	s.currentFilePath = absPath
	s.currentDir = filepath.Dir(absPath)
	s.memoryContent = nil
	s.memoryFileName = ""
	s.docSeq++

	if info, err := os.Stat(absPath); err == nil {
		s.lastModTime = info.ModTime()
		s.fileSize = info.Size()
	}
	s.mu.Unlock()
	s.notifyWatcher()

	if notify {
		s.TriggerEvent("reload")
	}
}

func (s *Server) setMemoryContent(name string, content []byte, notify bool) {
	s.mu.Lock()
	s.isMemoryOnly = true
	s.memoryFileName = name
	s.memoryContent = content
	s.currentFilePath = ""
	s.currentDir = ""
	s.lastModTime = time.Now()
	s.fileSize = int64(len(content))
	s.docSeq++
	s.mu.Unlock()
	s.notifyWatcher()

	if notify {
		s.TriggerEvent("reload")
	}
}

func (s *Server) newAssetHandler(subFS fs.FS) http.Handler {
	assetSrv := http.FileServer(http.FS(subFS))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		setSecurityHeaders(w)
		w.Header().Set("Cache-Control", "max-age=3600")
		assetSrv.ServeHTTP(w, r)
	})
}

func (s *Server) buildMux() *http.ServeMux {
	mux := http.NewServeMux()
	base := "/" + s.nonce

	mux.HandleFunc(base+"/", s.handleIndex)

	if subFS, err := fs.Sub(s.assetsFS, "assets"); err == nil {
		mux.Handle(base+"/assets/", http.StripPrefix(base+"/assets/", s.newAssetHandler(subFS)))
	}

	mux.HandleFunc(base+"/media/", s.handleMedia)
	mux.HandleFunc(base+"/addons/", s.handleAddon)
	mux.HandleFunc(base+"/activate", s.handleActivate)

	return mux
}

// contentSecurityPolicy locks the WebView2 document down: only self-hosted scripts may run
// (no inline handlers, no eval), frames/objects/forms are blocked, and connections may only
// reach the local origin. Remote images/media remain allowed for Markdown content.
const contentSecurityPolicy = "default-src 'none'; " +
	"script-src 'self'; " +
	"style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data: blob: http: https:; " +
	"media-src 'self' blob: http: https:; " +
	"font-src 'self' data:; " +
	"connect-src 'self'; " +
	"frame-src 'none'; " +
	"object-src 'none'; " +
	"base-uri 'none'; " +
	"form-action 'none'"

// mediaExtensionAllowlist restricts /media/ to inert image, audio, and video assets so a
// malicious document cannot load sibling HTML/SVG/JS files as same-origin script containers.
var mediaExtensionAllowlist = map[string]bool{
	".png": true, ".jpg": true, ".jpeg": true, ".gif": true, ".webp": true,
	".bmp": true, ".ico": true, ".svg": true, ".avif": true,
	".mp3": true, ".wav": true, ".ogg": true, ".m4a": true,
	".mp4": true, ".webm": true,
}

func setSecurityHeaders(w http.ResponseWriter) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
}

func (s *Server) handleIndex(w http.ResponseWriter, r *http.Request) {
	setSecurityHeaders(w)
	w.Header().Set("Content-Security-Policy", contentSecurityPolicy)
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Cache-Control", "no-store")
	if r.URL.Path != "/"+s.nonce+"/" {
		http.NotFound(w, r)
		return
	}
	data, err := s.assetsFS.ReadFile("assets/index.html")
	if err != nil {
		http.Error(w, "Template error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write(data)
}

func (s *Server) handleMedia(w http.ResponseWriter, r *http.Request) {
	s.mu.RLock()
	baseDir := s.currentDir
	s.mu.RUnlock()

	if baseDir == "" {
		http.NotFound(w, r)
		return
	}

	prefix := "/" + s.nonce + "/media/"
	relPath := strings.TrimPrefix(r.URL.Path, prefix)
	relPath = strings.TrimLeft(relPath, "/\\")
	cleanPath := filepath.Clean(filepath.FromSlash(relPath))
	if cleanPath == "." || filepath.IsAbs(cleanPath) || filepath.VolumeName(cleanPath) != "" {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}

	if !mediaExtensionAllowlist[strings.ToLower(filepath.Ext(cleanPath))] {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}

	fullPath := filepath.Join(baseDir, cleanPath)
	relToBase, err := filepath.Rel(baseDir, fullPath)
	if err != nil || relToBase == ".." || strings.HasPrefix(relToBase, ".."+string(filepath.Separator)) {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}

	// Resolve symlinks/junctions and re-check containment so a link inside the document
	// directory cannot expose files outside it.
	resolvedBase, baseErr := filepath.EvalSymlinks(baseDir)
	resolvedFull, fullErr := filepath.EvalSymlinks(fullPath)
	if baseErr != nil || fullErr != nil {
		http.NotFound(w, r)
		return
	}
	resolvedRel, relErr := filepath.Rel(resolvedBase, resolvedFull)
	if relErr != nil || resolvedRel == ".." || strings.HasPrefix(resolvedRel, ".."+string(filepath.Separator)) {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}
	info, statErr := os.Stat(resolvedFull)
	if statErr != nil || info.IsDir() {
		http.NotFound(w, r)
		return
	}

	setSecurityHeaders(w)
	// Inert policy for standalone media (notably SVG): even if opened directly, no scripts run.
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:")
	http.ServeFile(w, r, resolvedFull)
}

func (s *Server) handleAddon(w http.ResponseWriter, r *http.Request) {
	prefix := "/" + s.nonce + "/addons/"
	rest := strings.TrimPrefix(r.URL.Path, prefix)
	slashIdx := strings.IndexByte(rest, '/')
	if slashIdx <= 0 || slashIdx == len(rest)-1 {
		http.NotFound(w, r)
		return
	}
	id := rest[:slashIdx]
	relPath := rest[slashIdx+1:]
	fullPath, ok := s.addons.ResolveFile(id, relPath)
	if !ok {
		http.NotFound(w, r)
		return
	}
	setSecurityHeaders(w)
	w.Header().Set("Cache-Control", "no-store")
	http.ServeFile(w, r, fullPath)
}

func (s *Server) handleActivate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Path string `json:"path"`
	}
	_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&req)

	docPath := strings.TrimSpace(req.Path)
	if docPath != "" {
		if info, err := os.Stat(docPath); err != nil || info.IsDir() {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.WriteHeader(http.StatusNotFound)
			_ = json.NewEncoder(w).Encode(OpenResponse{OK: false, Error: "File not found"})
			return
		}
		s.setCurrentFile(docPath, false)
		s.TriggerEvent("open-doc")
	}

	s.mu.RLock()
	activateFn := s.onActivate
	s.mu.RUnlock()
	if activateFn != nil {
		activateFn()
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(OKResponse{OK: true})
}
