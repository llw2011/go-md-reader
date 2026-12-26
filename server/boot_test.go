package server

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"testing"
	"testing/fstest"
)

func TestBootURLHintsAndThemeWhitelist(t *testing.T) {
	srv := newTestServer(t, "")
	srv.uiPrefs = newUIPrefsStore(filepath.Join(t.TempDir(), "ui_prefs.json"))

	u, err := url.Parse(srv.BootURL(""))
	if err != nil {
		t.Fatalf("parse BootURL: %v", err)
	}
	if got := u.Query().Get("theme"); got != "light" {
		t.Fatalf("default theme = %q, want light", got)
	}
	if u.Query().Has("sb") {
		t.Fatalf("sb should be omitted when sidebar visible, got %v", u.Query())
	}

	th := "sepia"
	sb := true
	srv.uiPrefs.applyPatch(prefsPatch{Theme: &th, SidebarHidden: &sb})

	u, err = url.Parse(srv.BootURL("edit=1&goto=12:3"))
	if err != nil {
		t.Fatalf("parse BootURL: %v", err)
	}
	q := u.Query()
	if q.Get("theme") != "sepia" || q.Get("sb") != "1" {
		t.Fatalf("expected theme=sepia&sb=1, got %v", q)
	}
	if q.Get("edit") != "1" || q.Get("goto") != "12:3" {
		t.Fatalf("extra CLI query params were dropped: %v", q)
	}

	bad := `"onload=alert(1)`
	srv.uiPrefs.applyPatch(prefsPatch{Theme: &bad})
	if got := srv.UITheme(); got != "light" {
		t.Fatalf("invalid theme should fall back to light, got %q", got)
	}
}

func TestAssetsCacheHeaderAndStrictCSP(t *testing.T) {
	srv := newTestServer(t, "")
	mux := srv.buildMux()

	mapFS := fstest.MapFS{"app.js": {Data: []byte("console.log(1)")}}
	h := srv.newAssetHandler(mapFS)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/app.js", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("asset status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Cache-Control"); got != "max-age=3600" {
		t.Fatalf("assets Cache-Control = %q, want max-age=3600", got)
	}

	recIdx := httptest.NewRecorder()
	mux.ServeHTTP(recIdx, httptest.NewRequest(http.MethodGet, "/"+srv.Nonce()+"/", nil))
	if got := recIdx.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("index Cache-Control = %q, want no-store", got)
	}
	csp := recIdx.Header().Get("Content-Security-Policy")
	if csp != contentSecurityPolicy {
		t.Fatalf("CSP header altered: %q", csp)
	}
}
