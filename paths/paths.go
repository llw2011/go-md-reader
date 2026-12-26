// Package paths resolves per-user data locations and supports portable mode.
package paths

import (
	"os"
	"path/filepath"
)

// PortableFlagFile placed next to the executable switches all user data into <exeDir>/data.
const PortableFlagFile = "portable.flag"

// DataDir returns the per-user data root: <exeDir>/data in portable mode (portable.flag
// beside the executable), otherwise %LOCALAPPDATA%\GoMarkdownReader.
func DataDir() string {
	exeDir := ""
	if exe, err := os.Executable(); err == nil && exe != "" {
		exeDir = filepath.Dir(exe)
	}
	return resolveDataDir(exeDir, os.Getenv("LOCALAPPDATA"), os.TempDir())
}

// ConfigDir returns the directory for UI preferences. Non-portable installs keep the
// historical %APPDATA%\GoMarkdownReader location so existing preferences carry over;
// portable installs store preferences inside the portable data folder.
func ConfigDir() string {
	if IsPortable() {
		return DataDir()
	}
	if appData := os.Getenv("APPDATA"); appData != "" {
		return filepath.Join(appData, "GoMarkdownReader")
	}
	return DataDir()
}

// IsPortable reports whether a portable flag file exists next to the executable.
func IsPortable() bool {
	exe, err := os.Executable()
	if err != nil || exe == "" {
		return false
	}
	info, err := os.Stat(filepath.Join(filepath.Dir(exe), PortableFlagFile))
	return err == nil && !info.IsDir()
}

func resolveDataDir(exeDir, localApp, tempDir string) string {
	if exeDir != "" {
		if info, err := os.Stat(filepath.Join(exeDir, PortableFlagFile)); err == nil && !info.IsDir() {
			return filepath.Join(exeDir, "data")
		}
	}
	if localApp != "" {
		return filepath.Join(localApp, "GoMarkdownReader")
	}
	return filepath.Join(tempDir, "GoMarkdownReader")
}
