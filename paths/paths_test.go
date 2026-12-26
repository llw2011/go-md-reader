package paths

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveDataDirDefaultsToLocalAppData(t *testing.T) {
	exeDir := t.TempDir()
	localApp := t.TempDir()
	got := resolveDataDir(exeDir, localApp, "C:\\Temp")
	want := filepath.Join(localApp, "GoMarkdownReader")
	if got != want {
		t.Fatalf("resolveDataDir = %q, want %q", got, want)
	}
}

func TestResolveDataDirUsesPortableFlag(t *testing.T) {
	exeDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(exeDir, PortableFlagFile), []byte("portable"), 0644); err != nil {
		t.Fatal(err)
	}
	got := resolveDataDir(exeDir, t.TempDir(), "C:\\Temp")
	want := filepath.Join(exeDir, "data")
	if got != want {
		t.Fatalf("resolveDataDir = %q, want %q", got, want)
	}
}

func TestResolveDataDirFallsBackToTemp(t *testing.T) {
	exeDir := t.TempDir()
	got := resolveDataDir(exeDir, "", "C:\\Temp")
	want := filepath.Join("C:\\Temp", "GoMarkdownReader")
	if got != want {
		t.Fatalf("resolveDataDir = %q, want %q", got, want)
	}
}
