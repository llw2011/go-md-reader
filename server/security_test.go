package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestIndexServesStrictCSPHeaders(t *testing.T) {
	srv := newTestServer(t, "")
	mux := srv.buildMux()

	req := httptest.NewRequest(http.MethodGet, "/"+srv.Nonce()+"/", nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	csp := rec.Header().Get("Content-Security-Policy")
	if csp == "" {
		t.Fatal("expected Content-Security-Policy header on index response")
	}
	if !strings.Contains(csp, "script-src 'self'") {
		t.Errorf("expected script-src 'self' in CSP, got: %s", csp)
	}
	if strings.Contains(csp, "script-src 'self' 'unsafe-inline'") || strings.Contains(csp, "unsafe-eval") {
		t.Errorf("CSP must not allow inline/eval scripts, got: %s", csp)
	}
	if !strings.Contains(csp, "frame-src 'none'") || !strings.Contains(csp, "object-src 'none'") {
		t.Errorf("expected frame-src/object-src 'none' in CSP, got: %s", csp)
	}
	if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Errorf("expected X-Content-Type-Options nosniff, got %q", got)
	}
	if got := rec.Header().Get("X-Frame-Options"); got != "DENY" {
		t.Errorf("expected X-Frame-Options DENY, got %q", got)
	}
}

func TestMediaAllowlistBlocksActiveContentAndSetsHeaders(t *testing.T) {
	dir := t.TempDir()
	mustWrite := func(name, content string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	mustWrite("pic.png", "PNGDATA")
	mustWrite("vector.svg", `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)
	mustWrite("evil.html", `<script>parent.__appCall(1,"doc.save",{})</script>`)
	mustWrite("evil.js", `alert(1)`)
	mustWrite("notes.txt", `secret`)

	mdPath := filepath.Join(dir, "doc.md")
	if err := os.WriteFile(mdPath, []byte("# Doc"), 0644); err != nil {
		t.Fatal(err)
	}
	srv := newTestServer(t, mdPath)
	mux := srv.buildMux()
	base := "/" + srv.Nonce() + "/media/"

	// Allowed image type is served with hardened headers.
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, base+"pic.png", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != "PNGDATA" {
		t.Fatalf("expected 200 PNGDATA for png, got %d %q", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("expected nosniff on media response")
	}
	if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "default-src 'none'") {
		t.Errorf("expected inert CSP on media response, got %q", csp)
	}

	// SVG stays loadable as an image but is sandboxed so it cannot run scripts when opened directly.
	recSVG := httptest.NewRecorder()
	mux.ServeHTTP(recSVG, httptest.NewRequest(http.MethodGet, base+"vector.svg", nil))
	if recSVG.Code != http.StatusOK {
		t.Fatalf("expected 200 for svg, got %d", recSVG.Code)
	}
	if csp := recSVG.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "default-src 'none'") {
		t.Errorf("expected inert CSP for svg, got %q", csp)
	}

	// HTML/JS/TXT are rejected: no same-origin script container via /media/.
	for _, name := range []string{"evil.html", "evil.js", "notes.txt"} {
		recBad := httptest.NewRecorder()
		mux.ServeHTTP(recBad, httptest.NewRequest(http.MethodGet, base+name, nil))
		if recBad.Code != http.StatusForbidden {
			t.Errorf("expected 403 for %s, got %d", name, recBad.Code)
		}
	}
}

func TestMediaRejectsSymlinkEscape(t *testing.T) {
	outside := t.TempDir()
	secret := filepath.Join(outside, "secret.png")
	if err := os.WriteFile(secret, []byte("OUTSIDE"), 0644); err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	link := filepath.Join(dir, "leak.png")
	if err := os.Symlink(secret, link); err != nil {
		t.Skipf("symlink creation unavailable in this environment: %v", err)
	}
	mdPath := filepath.Join(dir, "doc.md")
	if err := os.WriteFile(mdPath, []byte("# Doc"), 0644); err != nil {
		t.Fatal(err)
	}

	srv := newTestServer(t, mdPath)
	mux := srv.buildMux()
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/"+srv.Nonce()+"/media/leak.png", nil))
	if rec.Code == http.StatusOK {
		t.Fatalf("expected symlink escape to be blocked, got 200 with body %q", rec.Body.String())
	}
}
