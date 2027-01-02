package server

import (
	"context"
	"encoding/json"
	"fmt"
	"os"

	"go-md-reader/assoc"
	"go-md-reader/updater"
)

func callNoArg[Resp any](fn func() (Resp, error)) (interface{}, error) {
	return fn()
}

func callTyped[Req any, Resp any](raw json.RawMessage, fn func(Req) (Resp, error)) (interface{}, error) {
	var req Req
	if len(raw) > 0 && string(raw) != "null" {
		if err := json.Unmarshal(raw, &req); err != nil {
			return nil, fmt.Errorf("参数解析失败: %w", err)
		}
	}
	return fn(req)
}

// HandleRPC dispatches typed application operations invoked from the WebView2 bridge or tests.
func (s *Server) HandleRPC(ctx context.Context, method string, rawParams json.RawMessage) (interface{}, error) {
	switch method {
	case "doc.get":
		return callNoArg(func() (DocumentResponse, error) { return s.GetFile(), nil })
	case "doc.siblings":
		return callNoArg(func() (SiblingsResponse, error) { return s.GetSiblings(), nil })
	case "doc.preview":
		return callTyped(rawParams, s.PreviewMarkdown)
	case "doc.format":
		return callTyped(rawParams, s.FormatMarkdown)
	case "doc.htmlToMarkdown":
		return callTyped(rawParams, s.HTMLToMarkdown)
	case "draft.save":
		return callTyped(rawParams, func(req DraftSaveRequest) (OKResponse, error) {
			if err := s.drafts.Save(req.Key, req.Name, req.Content); err != nil {
				return OKResponse{}, err
			}
			return OKResponse{OK: true}, nil
		})
	case "draft.load":
		return callTyped(rawParams, func(req DraftLoadRequest) (DraftLoadResponse, error) {
			rec, err := s.drafts.Load(req.Key)
			if err != nil {
				return DraftLoadResponse{}, err
			}
			if rec == nil {
				return DraftLoadResponse{OK: true, Exists: false}, nil
			}
			return DraftLoadResponse{
				OK:        true,
				Exists:    true,
				Content:   rec.Content,
				Name:      rec.Name,
				UpdatedAt: rec.UpdatedAt,
			}, nil
		})
	case "draft.clear":
		return callTyped(rawParams, func(req DraftLoadRequest) (OKResponse, error) {
			if err := s.drafts.Clear(req.Key); err != nil {
				return OKResponse{}, err
			}
			return OKResponse{OK: true}, nil
		})
	case "session.save":
		return callTyped(rawParams, func(req SessionSaveRequest) (OKResponse, error) {
			if err := s.session.Save([]byte(req.Data)); err != nil {
				return OKResponse{}, err
			}
			return OKResponse{OK: true}, nil
		})
	case "session.load":
		return callNoArg(func() (SessionLoadResponse, error) {
			data, exists, err := s.session.Load()
			if err != nil {
				return SessionLoadResponse{}, err
			}
			if !exists || len(data) == 0 {
				return SessionLoadResponse{OK: true, Exists: false}, nil
			}
			return SessionLoadResponse{OK: true, Exists: true, Data: json.RawMessage(data)}, nil
		})
	case "doc.importImage":
		return callTyped(rawParams, s.ImportImage)
	case "workspace.open":
		return callNoArg(s.OpenWorkspaceDialog)
	case "workspace.set":
		return callTyped(rawParams, s.SetWorkspacePath)
	case "fs.tree":
		return callTyped(rawParams, s.GetWorkspaceTree)
	case "history.list":
		return callTyped(rawParams, func(req HistoryListRequest) (HistoryListResponse, error) {
			path := req.Path
			if path == "" {
				s.mu.RLock()
				path = s.currentFilePath
				s.mu.RUnlock()
			}
			all := s.history.List(path)
			out := make([]historyMetaItem, 0, len(all))
			hiddenCount := 0
			for _, it := range all {
				if it.Hidden {
					hiddenCount++
					if !req.IncludeHidden {
						continue
					}
				}
				out = append(out, it)
			}
			return HistoryListResponse{OK: true, Items: out, HiddenCount: hiddenCount}, nil
		})
	case "history.updateMeta":
		return callTyped(rawParams, func(req HistoryUpdateMetaRequest) (HistoryUpdateMetaResponse, error) {
			path := req.Path
			if path == "" {
				s.mu.RLock()
				path = s.currentFilePath
				s.mu.RUnlock()
			}
			item, err := s.history.UpdateMeta(path, req.ID, req.Note, req.Hidden)
			if err != nil {
				return HistoryUpdateMetaResponse{}, err
			}
			return HistoryUpdateMetaResponse{OK: true, Item: &item}, nil
		})
	case "history.diff":
		return callTyped(rawParams, s.GetHistoryDiff)
	case "history.get":
		return callTyped(rawParams, func(req HistoryGetRequest) (HistoryGetResponse, error) {
			path := req.Path
			if path == "" {
				s.mu.RLock()
				path = s.currentFilePath
				s.mu.RUnlock()
			}
			content, err := s.history.Get(path, req.ID)
			if err != nil {
				return HistoryGetResponse{}, err
			}
			return HistoryGetResponse{OK: true, ID: req.ID, Content: content}, nil
		})
	case "search.files":
		return callTyped(rawParams, s.SearchFiles)
	case "doc.open":
		return callTyped(rawParams, s.OpenDocument)
	case "doc.save":
		return callTyped(rawParams, s.SaveDocument)
	case "task.toggle":
		return callTyped(rawParams, s.ToggleTaskItem)
	case "doc.close":
		return callNoArg(func() (OpenResponse, error) {
			s.ClearCurrentFile()
			return OpenResponse{OK: true}, nil
		})
	case "shell.openExternal":
		return callTyped(rawParams, func(req OpenExternalRequest) (OpenExternalResponse, error) {
			if err := OpenExternalURL(req.URL); err != nil {
				return OpenExternalResponse{}, err
			}
			return OpenExternalResponse{OK: true}, nil
		})
	case "doc.exists":
		return callTyped(rawParams, func(req PathsExistRequest) (PathsExistResponse, error) {
			n := len(req.Paths)
			if n > 20 {
				n = 20
			}
			exists := make(map[string]bool, n)
			for _, p := range req.Paths[:n] {
				if p == "" {
					continue
				}
				info, err := os.Stat(p)
				exists[p] = err == nil && !info.IsDir()
			}
			return PathsExistResponse{Exists: exists}, nil
		})
	case "prefs.get":
		return callNoArg(func() (UIPrefs, error) { return s.uiPrefs.get(), nil })
	case "prefs.update":
		return callTyped(rawParams, func(patch prefsPatch) (UIPrefsUpdateResponse, error) {
			return UIPrefsUpdateResponse{OK: true, Prefs: s.uiPrefs.applyPatch(patch)}, nil
		})
	case "tray.get":
		return callNoArg(func() (TrayPrefsState, error) { return s.GetTrayPrefs(), nil })
	case "tray.set":
		return callTyped(rawParams, func(req TrayPrefsState) (TrayPrefsState, error) {
			return s.SetTrayPrefs(req.MinimizeToTray), nil
		})
	case "assoc.get":
		return callNoArg(func() (assoc.Status, error) { return assoc.GetStatus(""), nil })
	case "assoc.apply":
		return callTyped(rawParams, s.ApplyAssoc)
	case "assoc.notepad.get":
		return callNoArg(func() (NotepadStatusResponse, error) {
			return NotepadStatusResponse{OK: true, Status: assoc.GetNotepadStatus()}, nil
		})
	case "assoc.notepad.set":
		return callTyped(rawParams, s.SetNotepadReplaced)
	case "ota.config.get":
		return callNoArg(func() (updater.ConfigView, error) { return s.updater.GetConfigView(), nil })
	case "ota.config.save":
		return callTyped(rawParams, s.SaveOTAConfig)
	case "ota.check":
		return callNoArg(func() (OTACheckResponse, error) { return s.CheckOTAUpdate(ctx) })
	case "ota.download":
		return callNoArg(func() (OTADownloadResponse, error) { return s.DownloadOTAUpdate(ctx) })
	case "ota.apply":
		return callNoArg(s.ApplyOTAUpdate)
	case "addons.list":
		return callNoArg(func() (AddonsListResponse, error) {
			return AddonsListResponse{OK: true, Addons: s.addons.List()}, nil
		})
	case "addons.install":
		return callTyped(rawParams, func(req AddonActionRequest) (AddonInstallResponse, error) {
			return s.InstallAddon(ctx, req)
		})
	case "addons.toggle":
		return callTyped(rawParams, s.ToggleAddon)
	case "addons.remove":
		return callTyped(rawParams, s.RemoveAddon)
	default:
		return nil, fmt.Errorf("未知操作: %s", method)
	}
}
