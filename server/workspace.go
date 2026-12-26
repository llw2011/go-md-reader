package server

import (
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"go-md-reader/dialog"
)

const maxWorkspaceTreeEntries = 600

var workspaceExtraReadableExts = map[string]bool{
	".docx": true, ".doc": true, ".xlsx": true, ".xls": true, ".pptx": true,
	".epub": true, ".pdf": true, ".md": true, ".markdown": true,
}

func isWorkspaceReadableFile(name string) bool {
	ext := strings.ToLower(filepath.Ext(name))
	if searchTextExts[ext] || imageExtensionAllowlist[ext] || workspaceExtraReadableExts[ext] {
		return true
	}
	return ext == ".go" || ext == ".py" || ext == ".js" || ext == ".ts"
}

// isPathWithinRoot reports whether target is inside root (case-insensitive on Windows).
func isPathWithinRoot(root, target string) bool {
	rootClean := filepath.Clean(root)
	targetClean := filepath.Clean(target)
	rel, err := filepath.Rel(rootClean, targetClean)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)))
}

func (s *Server) workspaceRootPath() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.workspaceRoot != "" {
		return s.workspaceRoot
	}
	return s.currentDir
}

func (s *Server) setWorkspaceRoot(dir string) (WorkspaceTreeResponse, error) {
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		return WorkspaceTreeResponse{}, errors.New("所选路径不是有效文件夹")
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return WorkspaceTreeResponse{}, err
	}
	s.mu.Lock()
	s.workspaceRoot = abs
	s.mu.Unlock()
	s.uiPrefs.applyPatch(prefsPatch{WorkspaceDir: &abs})
	return s.GetWorkspaceTree(WorkspaceTreeRequest{})
}

func (s *Server) OpenWorkspaceDialog() (WorkspaceTreeResponse, error) {
	dir, err := dialog.SelectFolder("选择文件夹作为文件树工作区")
	if err != nil {
		return WorkspaceTreeResponse{OK: false}, err
	}
	if dir == "" {
		return WorkspaceTreeResponse{OK: false}, nil
	}
	return s.setWorkspaceRoot(dir)
}

func (s *Server) SetWorkspacePath(req WorkspaceSetRequest) (WorkspaceTreeResponse, error) {
	if strings.TrimSpace(req.Path) == "" {
		return WorkspaceTreeResponse{}, errors.New("文件夹路径不能为空")
	}
	return s.setWorkspaceRoot(req.Path)
}

// GetWorkspaceTree returns one level of children for a folder in the active workspace.
// Directories are returned before files; hidden directories and dependency caches are skipped.
func (s *Server) GetWorkspaceTree(req WorkspaceTreeRequest) (WorkspaceTreeResponse, error) {
	root := s.workspaceRootPath()
	if root == "" {
		return WorkspaceTreeResponse{OK: true, Root: "", Dir: "", Entries: []WorkspaceEntry{}}, nil
	}
	rootAbs, err := filepath.Abs(root)
	if err != nil {
		return WorkspaceTreeResponse{}, err
	}
	dir := strings.TrimSpace(req.Dir)
	if dir == "" {
		dir = rootAbs
	}
	dirAbs, err := filepath.Abs(dir)
	if err != nil {
		return WorkspaceTreeResponse{}, err
	}
	if !isPathWithinRoot(rootAbs, dirAbs) {
		return WorkspaceTreeResponse{}, errors.New("目录不在当前工作区内")
	}
	info, err := os.Stat(dirAbs)
	if err != nil || !info.IsDir() {
		return WorkspaceTreeResponse{}, errors.New("目录不存在或无法访问")
	}
	entries, err := os.ReadDir(dirAbs)
	if err != nil {
		return WorkspaceTreeResponse{}, err
	}

	resp := WorkspaceTreeResponse{
		OK:      true,
		Root:    rootAbs,
		Dir:     dirAbs,
		Entries: []WorkspaceEntry{},
	}
	if filepath.Clean(dirAbs) != filepath.Clean(rootAbs) {
		resp.Parent = filepath.Dir(dirAbs)
	}

	dirs := make([]WorkspaceEntry, 0)
	files := make([]WorkspaceEntry, 0)
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		full := filepath.Join(dirAbs, name)
		if e.IsDir() {
			if searchSkipDirs[name] {
				continue
			}
			dirs = append(dirs, WorkspaceEntry{Name: name, Path: full, IsDir: true})
		} else if isWorkspaceReadableFile(name) {
			var size int64
			if fi, fiErr := e.Info(); fiErr == nil {
				size = fi.Size()
			}
			files = append(files, WorkspaceEntry{
				Name: name,
				Path: full,
				Ext:  strings.ToLower(filepath.Ext(name)),
				Size: size,
			})
		}
	}
	sort.Slice(dirs, func(i, j int) bool { return strings.ToLower(dirs[i].Name) < strings.ToLower(dirs[j].Name) })
	sort.Slice(files, func(i, j int) bool { return strings.ToLower(files[i].Name) < strings.ToLower(files[j].Name) })

	all := append(dirs, files...)
	if len(all) > maxWorkspaceTreeEntries {
		all = all[:maxWorkspaceTreeEntries]
		resp.Truncated = true
	}
	resp.Entries = all
	return resp, nil
}
