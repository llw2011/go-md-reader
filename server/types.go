package server

import (
	"encoding/json"

	"go-md-reader/addons"
	"go-md-reader/assoc"
	"go-md-reader/parser"
	"go-md-reader/updater"
)

// DocumentResponse is the strongly-typed payload returned for active document reads.
type DocumentResponse struct {
	HasFile       bool             `json:"hasFile"`
	DocSeq        uint64           `json:"docSeq"`
	Filename      string           `json:"filename,omitempty"`
	Filepath      string           `json:"filepath,omitempty"`
	HTML          string           `json:"html,omitempty"`
	TOC           []parser.TOCItem `json:"toc,omitempty"`
	WordCount     int              `json:"wordCount,omitempty"`
	LineCount     int              `json:"lineCount,omitempty"`
	FileSize      int64            `json:"fileSize,omitempty"`
	ModTime       string           `json:"modTime,omitempty"`
	IsMemory      bool             `json:"isMemory,omitempty"`
	IsConverted   bool             `json:"isConverted,omitempty"`
	FormatNote    string           `json:"formatNote,omitempty"`
	RawContent    string           `json:"rawContent,omitempty"`
	Encoding      string           `json:"encoding,omitempty"`
	EOL           string           `json:"eol,omitempty"`
	IsImage       bool             `json:"isImage,omitempty"`
	ImageURL      string           `json:"imageUrl,omitempty"`
	LoadErrorKind string           `json:"loadErrorKind,omitempty"`
	LoadError     string           `json:"loadError,omitempty"`
}

// PathsExistRequest checks whether a bounded batch of file paths currently exist on disk.
type PathsExistRequest struct {
	Paths []string `json:"paths"`
}

// PathsExistResponse maps each checked path to whether it exists as a non-directory file.
type PathsExistResponse struct {
	Exists map[string]bool `json:"exists"`
}

// SiblingItem describes a supported document file in the active folder.
type SiblingItem struct {
	Name      string `json:"name"`
	Path      string `json:"path"`
	Ext       string `json:"ext"`
	Size      int64  `json:"size"`
	IsCurrent bool   `json:"isCurrent"`
}

// SiblingsResponse lists supported sibling files alongside the active directory.
type SiblingsResponse struct {
	Dir   string        `json:"dir"`
	Files []SiblingItem `json:"files"`
}

// ContentRequest passes raw Markdown text for preview or formatting.
type ContentRequest struct {
	Content  string `json:"content"`
	Filename string `json:"filename,omitempty"`
}

// FormatRequest carries raw text plus optional explicit formatting/cleaning options.
type FormatRequest struct {
	Content  string                `json:"content"`
	Filename string                `json:"filename,omitempty"`
	Options  *parser.FormatOptions `json:"options,omitempty"`
}

// PreviewResponse holds rendered HTML, TOC, and word count for live preview.
type PreviewResponse struct {
	HTML      string           `json:"html"`
	TOC       []parser.TOCItem `json:"toc"`
	WordCount int              `json:"wordCount"`
}

// FormatResponse holds formatted Markdown text and its refreshed HTML preview.
type FormatResponse struct {
	OK        bool             `json:"ok"`
	Content   string           `json:"content"`
	Changed   bool             `json:"changed"`
	HTML      string           `json:"html"`
	TOC       []parser.TOCItem `json:"toc"`
	WordCount int              `json:"wordCount"`
}

// OpenRequest unifies dialog, path, text-content, and binary document opening modes.
type OpenRequest struct {
	Mode       string `json:"mode"` // "dialog" | "path" | "relative" | "content" | "binary"
	Path       string `json:"path,omitempty"`
	Name       string `json:"name,omitempty"`
	Content    string `json:"content,omitempty"`
	DataBase64 string `json:"dataBase64,omitempty"`
}

// OpenResponse reports the outcome of an open-document operation.
type OpenResponse struct {
	OK     bool   `json:"ok"`
	Opened bool   `json:"opened"`
	Path   string `json:"path,omitempty"`
	Error  string `json:"error,omitempty"`
}

// SaveRequest unifies save, save-as (.md), and save-html (.html) operations.
type SaveRequest struct {
	Mode     string `json:"mode"` // "save" | "saveAs" | "saveHtml"
	Content  string `json:"content,omitempty"`
	HTML     string `json:"html,omitempty"`
	Filename string `json:"filename,omitempty"`
	Encoding string `json:"encoding,omitempty"`
	EOL      string `json:"eol,omitempty"`
}

// SaveResponse reports the saved disk path or cancellation state.
type SaveResponse struct {
	Saved bool   `json:"saved"`
	Path  string `json:"path,omitempty"`
	Error string `json:"error,omitempty"`
}

// UIPrefsUpdateResponse returns the persisted UI preferences after a patch.
type UIPrefsUpdateResponse struct {
	OK    bool    `json:"ok"`
	Prefs UIPrefs `json:"prefs"`
}

// TrayPrefsState gets or updates the minimize-to-tray preference.
type TrayPrefsState struct {
	OK             bool `json:"ok,omitempty"`
	MinimizeToTray bool `json:"minimizeToTray"`
}

// AssocApplyRequest updates Windows file associations and explorer context menu entry.
type AssocApplyRequest struct {
	Extensions  []string `json:"extensions"`
	ContextMenu bool     `json:"contextMenu"`
}

// NotepadSetRequest enables or restores Windows Notepad IFEO replacement.
type NotepadSetRequest struct {
	Replace bool `json:"replace"`
}

// NotepadStatusResponse returns the current Notepad IFEO status.
type NotepadStatusResponse struct {
	OK     bool                `json:"ok"`
	Status assoc.NotepadStatus `json:"status"`
}

// OTAConfigRequest updates OTA update configuration.
type OTAConfigRequest struct {
	IncludePrerelease bool `json:"includePrerelease"`
}

// OTAConfigSaveResponse returns the sanitized persisted OTA config view.
type OTAConfigSaveResponse struct {
	OK     bool               `json:"ok"`
	Config updater.ConfigView `json:"config"`
}

// OTACheckResponse wraps the latest release check output.
type OTACheckResponse struct {
	OK     bool                  `json:"ok"`
	Result updater.CheckResult   `json:"result"`
	Staged *updater.StagedUpdate `json:"staged,omitempty"`
}

// OTADownloadResponse wraps the staged update artifact metadata.
type OTADownloadResponse struct {
	OK     bool                 `json:"ok"`
	Staged updater.StagedUpdate `json:"staged"`
}

// OKResponse is a minimal typed acknowledgment payload.
type OKResponse struct {
	OK bool `json:"ok"`
}

// AddonActionRequest identifies a curated optional addon for install or removal.
type AddonActionRequest struct {
	ID string `json:"id"`
}

// AddonToggleRequest enables or disables an installed optional addon.
type AddonToggleRequest struct {
	ID      string `json:"id"`
	Enabled bool   `json:"enabled"`
}

// AddonsListResponse returns status for all curated optional addons.
type AddonsListResponse struct {
	OK     bool                 `json:"ok"`
	Addons []addons.AddonStatus `json:"addons"`
}

// AddonInstallResponse returns the installed addon and refreshed catalog state.
type AddonInstallResponse struct {
	OK     bool                 `json:"ok"`
	Addon  addons.AddonStatus   `json:"addon"`
	Addons []addons.AddonStatus `json:"addons"`
}

// OpenExternalRequest carries a hyperlink URL to open in the OS browser/mail client.
type OpenExternalRequest struct {
	URL string `json:"url"`
}

// OpenExternalResponse reports that the shell launch succeeded.
type OpenExternalResponse struct {
	OK bool `json:"ok"`
}

// DraftSaveRequest persists an auto-saved editor draft keyed by document path or tab id.
type DraftSaveRequest struct {
	Key     string `json:"key"`
	Name    string `json:"name,omitempty"`
	Content string `json:"content"`
}

// DraftLoadRequest identifies the draft to restore.
type DraftLoadRequest struct {
	Key string `json:"key"`
}

// DraftLoadResponse reports whether a matching draft exists and returns its content.
type DraftLoadResponse struct {
	OK        bool   `json:"ok"`
	Exists    bool   `json:"exists"`
	Content   string `json:"content,omitempty"`
	Name      string `json:"name,omitempty"`
	UpdatedAt string `json:"updatedAt,omitempty"`
}

// HTMLToMarkdownRequest carries pasted HTML for conversion into Markdown.
type HTMLToMarkdownRequest struct {
	HTML string `json:"html"`
}

// HTMLToMarkdownResponse returns the converted Markdown text.
type HTMLToMarkdownResponse struct {
	OK       bool   `json:"ok"`
	Markdown string `json:"markdown"`
}

// SessionSaveRequest persists the frontend tab/view session.
type SessionSaveRequest struct {
	Data json.RawMessage `json:"data"`
}

// SessionLoadResponse returns the persisted session payload when present.
type SessionLoadResponse struct {
	OK     bool            `json:"ok"`
	Exists bool            `json:"exists"`
	Data   json.RawMessage `json:"data,omitempty"`
}

// ImportImageRequest stores a pasted/dropped image next to the active document.
type ImportImageRequest struct {
	Name       string `json:"name"`
	DataBase64 string `json:"dataBase64"`
}

// ImportImageResponse returns the relative path and Markdown snippet of the stored image.
type ImportImageResponse struct {
	OK       bool   `json:"ok"`
	Path     string `json:"path"`
	Markdown string `json:"markdown"`
}

// SearchFilesRequest configures a cross-file text search rooted at the active directory.
type SearchFilesRequest struct {
	Query         string `json:"query"`
	Regex         bool   `json:"regex"`
	CaseSensitive bool   `json:"caseSensitive"`
	WholeWord     bool   `json:"wholeWord"`
}

// SearchFileMatch describes one matching line inside a sibling document.
type SearchFileMatch struct {
	File string `json:"file"`
	Path string `json:"path"`
	Line int    `json:"line"`
	Col  int    `json:"col"`
	Text string `json:"text"`
}

// SearchFilesResponse lists cross-file search hits.
type SearchFilesResponse struct {
	OK           bool              `json:"ok"`
	Results      []SearchFileMatch `json:"results"`
	Truncated    bool              `json:"truncated"`
	FilesScanned int               `json:"filesScanned"`
}

// WorkspaceSetRequest sets the file-tree workspace root folder.
type WorkspaceSetRequest struct {
	Path string `json:"path"`
}

// WorkspaceTreeRequest asks for direct children of a folder (empty = workspace root).
type WorkspaceTreeRequest struct {
	Dir string `json:"dir,omitempty"`
}

// WorkspaceEntry describes a directory or readable file inside a workspace folder.
type WorkspaceEntry struct {
	Name  string `json:"name"`
	Path  string `json:"path"`
	Ext   string `json:"ext,omitempty"`
	IsDir bool   `json:"isDir"`
	Size  int64  `json:"size,omitempty"`
}

// WorkspaceTreeResponse returns one directory level plus workspace metadata.
type WorkspaceTreeResponse struct {
	OK        bool             `json:"ok"`
	Root      string           `json:"root"`
	Dir       string           `json:"dir"`
	Parent    string           `json:"parent,omitempty"`
	Entries   []WorkspaceEntry `json:"entries"`
	Truncated bool             `json:"truncated,omitempty"`
}

// HistoryListRequest identifies a document whose snapshots should be listed.
type HistoryListRequest struct {
	Path          string `json:"path,omitempty"`
	IncludeHidden bool   `json:"includeHidden,omitempty"`
}

// HistoryListResponse returns newest-first snapshot metadata.
type HistoryListResponse struct {
	OK          bool              `json:"ok"`
	Items       []historyMetaItem `json:"items"`
	HiddenCount int               `json:"hiddenCount"`
}

// HistoryGetRequest identifies one snapshot to read.
type HistoryGetRequest struct {
	Path string `json:"path,omitempty"`
	ID   string `json:"id"`
}

// HistoryGetResponse returns snapshot content.
type HistoryGetResponse struct {
	OK      bool   `json:"ok"`
	ID      string `json:"id"`
	Content string `json:"content"`
}
