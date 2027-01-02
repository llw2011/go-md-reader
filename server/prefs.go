package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"go-md-reader/paths"
)

// RecentFileEntry represents a recently opened document in persistent UI preferences.
type RecentFileEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

// UIPrefs stores reader preferences across random-port WebView2 restarts.
type UIPrefs struct {
	Theme           string            `json:"theme"`
	FontSize        int               `json:"fontSize"`
	FontFamily      string            `json:"fontFamily"`
	ContentWidth    string            `json:"contentWidth"`
	TabTitleMode    string            `json:"tabTitleMode"`
	SidebarHidden   bool              `json:"sidebarHidden"`
	SidebarWidth    int               `json:"sidebarWidth"`
	EditorSplit     int               `json:"editorSplit"`
	EditorSplitDir  string            `json:"editorSplitDir"`
	EditorWrap      bool              `json:"editorWrap"`
	EditorTabSize   int               `json:"editorTabSize"`
	CodeLineNumbers bool              `json:"codeLineNumbers"`
	TypewriterMode  bool              `json:"typewriterMode"`
	FocusParagraph  bool              `json:"focusParagraph"`
	WorkspaceDir    string            `json:"workspaceDir"`
	LastRunVersion  string            `json:"lastRunVersion"`
	RecentFiles     []RecentFileEntry `json:"recentFiles"`
	ScrollPositions map[string]int    `json:"scrollPositions"`
}

type prefsPatch struct {
	Theme           *string            `json:"theme,omitempty"`
	FontSize        *int               `json:"fontSize,omitempty"`
	FontFamily      *string            `json:"fontFamily,omitempty"`
	ContentWidth    *string            `json:"contentWidth,omitempty"`
	TabTitleMode    *string            `json:"tabTitleMode,omitempty"`
	SidebarHidden   *bool              `json:"sidebarHidden,omitempty"`
	SidebarWidth    *int               `json:"sidebarWidth,omitempty"`
	EditorSplit     *int               `json:"editorSplit,omitempty"`
	EditorSplitDir  *string            `json:"editorSplitDir,omitempty"`
	EditorWrap      *bool              `json:"editorWrap,omitempty"`
	EditorTabSize   *int               `json:"editorTabSize,omitempty"`
	CodeLineNumbers *bool              `json:"codeLineNumbers,omitempty"`
	TypewriterMode  *bool              `json:"typewriterMode,omitempty"`
	FocusParagraph  *bool              `json:"focusParagraph,omitempty"`
	WorkspaceDir    *string            `json:"workspaceDir,omitempty"`
	LastRunVersion  *string            `json:"lastRunVersion,omitempty"`
	RecentFiles     *[]RecentFileEntry `json:"recentFiles,omitempty"`
	ScrollPath      *string            `json:"scrollPath,omitempty"`
	ScrollTop       *int               `json:"scrollTop,omitempty"`
	ScrollPositions *map[string]int    `json:"scrollPositions,omitempty"`
}

type uiPrefsStore struct {
	mu       sync.Mutex
	filePath string
	prefs    UIPrefs
}

func defaultUIPrefsPath() string {
	return filepath.Join(paths.ConfigDir(), "ui_prefs.json")
}

func newUIPrefsStore(filePath string) *uiPrefsStore {
	if filePath == "" {
		filePath = defaultUIPrefsPath()
	}
	st := &uiPrefsStore{
		filePath: filePath,
		prefs: UIPrefs{
			Theme:           "light",
			FontSize:        16,
			FontFamily:      "sans",
			ContentWidth:    "standard",
			TabTitleMode:    "filename",
			SidebarWidth:    292,
			EditorSplit:     50,
			EditorSplitDir:  "horizontal",
			EditorWrap:      true,
			EditorTabSize:   4,
			ScrollPositions: map[string]int{},
		},
	}
	st.loadLocked()
	return st
}

func normalizeFontFamily(v string) string {
	if v == "serif" {
		return "serif"
	}
	return "sans"
}

func normalizeContentWidth(v string) string {
	switch v {
	case "narrow", "standard", "wide":
		return v
	default:
		return "standard"
	}
}

func normalizeTabTitleMode(v string) string {
	if v == "heading" {
		return "heading"
	}
	return "filename"
}

func normalizeEditorSplitDir(v string) string {
	if v == "vertical" {
		return "vertical"
	}
	return "horizontal"
}

func normalizeEditorTabSize(v int) int {
	if v < 2 || v > 8 {
		return 4
	}
	return v
}

func (st *uiPrefsStore) loadLocked() {
	data, err := os.ReadFile(st.filePath)
	if err != nil {
		return
	}
	var loaded UIPrefs
	if err := json.Unmarshal(data, &loaded); err != nil {
		return
	}
	if loaded.Theme != "" {
		st.prefs.Theme = loaded.Theme
	}
	if loaded.FontSize >= 12 && loaded.FontSize <= 26 {
		st.prefs.FontSize = loaded.FontSize
	}
	st.prefs.FontFamily = normalizeFontFamily(loaded.FontFamily)
	st.prefs.ContentWidth = normalizeContentWidth(loaded.ContentWidth)
	st.prefs.TabTitleMode = normalizeTabTitleMode(loaded.TabTitleMode)
	st.prefs.SidebarHidden = loaded.SidebarHidden
	if loaded.SidebarWidth >= 200 && loaded.SidebarWidth <= 520 {
		st.prefs.SidebarWidth = loaded.SidebarWidth
	}
	if loaded.EditorSplit >= 30 && loaded.EditorSplit <= 70 {
		st.prefs.EditorSplit = loaded.EditorSplit
	}
	// EditorWrap defaults to true when absent from an older prefs file.
	var rawKeys map[string]json.RawMessage
	if json.Unmarshal(data, &rawKeys) == nil {
		if _, ok := rawKeys["editorWrap"]; !ok {
			st.prefs.EditorWrap = true
		} else {
			st.prefs.EditorWrap = loaded.EditorWrap
		}
	}
	st.prefs.EditorSplitDir = normalizeEditorSplitDir(loaded.EditorSplitDir)
	st.prefs.EditorTabSize = normalizeEditorTabSize(loaded.EditorTabSize)
	st.prefs.CodeLineNumbers = loaded.CodeLineNumbers
	st.prefs.TypewriterMode = loaded.TypewriterMode
	st.prefs.FocusParagraph = loaded.FocusParagraph
	if len(loaded.WorkspaceDir) <= 512 {
		st.prefs.WorkspaceDir = loaded.WorkspaceDir
	}
	if len(loaded.LastRunVersion) <= 32 {
		st.prefs.LastRunVersion = loaded.LastRunVersion
	}
	if len(loaded.RecentFiles) > 10 {
		loaded.RecentFiles = loaded.RecentFiles[:10]
	}
	st.prefs.RecentFiles = loaded.RecentFiles
	if loaded.ScrollPositions != nil {
		st.prefs.ScrollPositions = sanitizeScrollPositions(loaded.ScrollPositions)
	}
}

const (
	maxScrollPositionEntries = 200
	maxScrollPositionKeyLen  = 512
)

// sanitizeScrollPositions bounds the persisted scroll map so oversized payloads from the
// frontend cannot bloat ui_prefs.json or slow startup.
func sanitizeScrollPositions(src map[string]int) map[string]int {
	out := make(map[string]int, len(src))
	for k, v := range src {
		key := strings.TrimSpace(k)
		if key == "" || len(key) > maxScrollPositionKeyLen {
			continue
		}
		if v < 0 {
			v = 0
		}
		out[key] = v
		if len(out) >= maxScrollPositionEntries {
			break
		}
	}
	return out
}

// cloneLocked returns a deep copy of the current prefs; callers must hold st.mu.
func (st *uiPrefsStore) cloneLocked() UIPrefs {
	out := st.prefs
	if st.prefs.RecentFiles != nil {
		out.RecentFiles = append([]RecentFileEntry(nil), st.prefs.RecentFiles...)
	}
	out.ScrollPositions = make(map[string]int, len(st.prefs.ScrollPositions))
	for k, v := range st.prefs.ScrollPositions {
		out.ScrollPositions[k] = v
	}
	return out
}

func (st *uiPrefsStore) get() UIPrefs {
	st.mu.Lock()
	defer st.mu.Unlock()
	return st.cloneLocked()
}

func (st *uiPrefsStore) applyPatch(p prefsPatch) UIPrefs {
	st.mu.Lock()
	defer st.mu.Unlock()

	if p.Theme != nil && *p.Theme != "" {
		st.prefs.Theme = *p.Theme
	}
	if p.FontSize != nil && *p.FontSize >= 12 && *p.FontSize <= 26 {
		st.prefs.FontSize = *p.FontSize
	}
	if p.FontFamily != nil {
		st.prefs.FontFamily = normalizeFontFamily(*p.FontFamily)
	}
	if p.ContentWidth != nil {
		st.prefs.ContentWidth = normalizeContentWidth(*p.ContentWidth)
	}
	if p.TabTitleMode != nil {
		st.prefs.TabTitleMode = normalizeTabTitleMode(*p.TabTitleMode)
	}
	if p.SidebarHidden != nil {
		st.prefs.SidebarHidden = *p.SidebarHidden
	}
	if p.SidebarWidth != nil && *p.SidebarWidth >= 200 && *p.SidebarWidth <= 520 {
		st.prefs.SidebarWidth = *p.SidebarWidth
	}
	if p.EditorSplit != nil && *p.EditorSplit >= 30 && *p.EditorSplit <= 70 {
		st.prefs.EditorSplit = *p.EditorSplit
	}
	if p.EditorSplitDir != nil {
		st.prefs.EditorSplitDir = normalizeEditorSplitDir(*p.EditorSplitDir)
	}
	if p.EditorWrap != nil {
		st.prefs.EditorWrap = *p.EditorWrap
	}
	if p.EditorTabSize != nil {
		st.prefs.EditorTabSize = normalizeEditorTabSize(*p.EditorTabSize)
	}
	if p.CodeLineNumbers != nil {
		st.prefs.CodeLineNumbers = *p.CodeLineNumbers
	}
	if p.TypewriterMode != nil {
		st.prefs.TypewriterMode = *p.TypewriterMode
	}
	if p.FocusParagraph != nil {
		st.prefs.FocusParagraph = *p.FocusParagraph
	}
	if p.WorkspaceDir != nil && len(*p.WorkspaceDir) <= 512 {
		st.prefs.WorkspaceDir = *p.WorkspaceDir
	}
	if p.LastRunVersion != nil && len(*p.LastRunVersion) <= 32 {
		st.prefs.LastRunVersion = *p.LastRunVersion
	}
	if p.RecentFiles != nil {
		list := *p.RecentFiles
		if len(list) > 10 {
			list = list[:10]
		}
		st.prefs.RecentFiles = append([]RecentFileEntry(nil), list...)
	}
	if p.ScrollPositions != nil {
		st.prefs.ScrollPositions = sanitizeScrollPositions(*p.ScrollPositions)
	}
	if p.ScrollPath != nil && *p.ScrollPath != "" && p.ScrollTop != nil {
		if st.prefs.ScrollPositions == nil {
			st.prefs.ScrollPositions = map[string]int{}
		}
		// Keep map bounded cleanly
		if len(st.prefs.ScrollPositions) >= 60 {
			for k := range st.prefs.ScrollPositions {
				if k != *p.ScrollPath {
					delete(st.prefs.ScrollPositions, k)
					break
				}
			}
		}
		st.prefs.ScrollPositions[*p.ScrollPath] = *p.ScrollTop
	}

	_ = st.saveLocked()
	return st.cloneLocked()
}

func (st *uiPrefsStore) saveLocked() error {
	if err := os.MkdirAll(filepath.Dir(st.filePath), 0755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(st.prefs, "", "  ")
	if err != nil {
		return err
	}
	tmp := st.filePath + ".tmp"
	if err := os.WriteFile(tmp, data, 0644); err != nil {
		return err
	}
	return os.Rename(tmp, st.filePath)
}
