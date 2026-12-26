package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const maxDraftContentBytes = 8 << 20

// DraftRecord is a single auto-saved editor draft persisted under %LOCALAPPDATA%.
type DraftRecord struct {
	Key       string `json:"key"`
	Name      string `json:"name"`
	Content   string `json:"content"`
	UpdatedAt string `json:"updatedAt"`
}

type draftStore struct {
	mu  sync.Mutex
	dir string
}

func defaultDraftsDir() string {
	localApp := os.Getenv("LOCALAPPDATA")
	if localApp == "" {
		localApp = os.TempDir()
	}
	return filepath.Join(localApp, "GoMarkdownReader", "drafts")
}

func newDraftStore(dir string) *draftStore {
	if dir == "" {
		dir = defaultDraftsDir()
	}
	return &draftStore{dir: dir}
}

func (d *draftStore) filePath(key string) (string, bool) {
	k := strings.TrimSpace(key)
	if k == "" || len(k) > 4096 {
		return "", false
	}
	sum := sha256.Sum256([]byte(k))
	return filepath.Join(d.dir, hex.EncodeToString(sum[:])+".json"), true
}

// Save writes a draft atomically (tmp + rename). Empty content clears the draft.
func (d *draftStore) Save(key, name, content string) error {
	path, ok := d.filePath(key)
	if !ok {
		return errInvalidDraftKey
	}
	if content == "" {
		return d.Clear(key)
	}
	if len(content) > maxDraftContentBytes {
		return errDraftTooLarge
	}

	d.mu.Lock()
	defer d.mu.Unlock()
	if err := os.MkdirAll(d.dir, 0700); err != nil {
		return err
	}
	rec := DraftRecord{
		Key:       strings.TrimSpace(key),
		Name:      strings.TrimSpace(name),
		Content:   content,
		UpdatedAt: time.Now().Format("2006-01-02 15:04:05"),
	}
	data, err := json.Marshal(rec)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

// Load returns the stored draft for key, if any.
func (d *draftStore) Load(key string) (*DraftRecord, error) {
	path, ok := d.filePath(key)
	if !ok {
		return nil, errInvalidDraftKey
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var rec DraftRecord
	if err := json.Unmarshal(data, &rec); err != nil {
		return nil, nil
	}
	if rec.Key != strings.TrimSpace(key) {
		return nil, nil
	}
	return &rec, nil
}

// Clear removes the draft for key.
func (d *draftStore) Clear(key string) error {
	path, ok := d.filePath(key)
	if !ok {
		return errInvalidDraftKey
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

type draftError string

func (e draftError) Error() string { return string(e) }

const (
	errInvalidDraftKey draftError = "草稿标识无效"
	errDraftTooLarge   draftError = "草稿内容超出大小限制"
)
