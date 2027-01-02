package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"go-md-reader/paths"
)

const (
	maxHistorySnapshots = 30
	maxHistoryDocBytes  = 8 << 20
)

var historyIDPattern = regexp.MustCompile(`^[0-9]{8}-[0-9]{6}(-[0-9]+)?$`)

type historyMetaItem struct {
	ID        string `json:"id"`
	CreatedAt string `json:"createdAt"`
	Size      int    `json:"size"`
	Preview   string `json:"preview"`
	Note      string `json:"note,omitempty"`
	Hidden    bool   `json:"hidden,omitempty"`
}

// historyStore keeps bounded per-file snapshots of saved content under DataDir/history.
type historyStore struct {
	mu      sync.Mutex
	rootDir string
}

func defaultHistoryDir() string {
	return filepath.Join(paths.DataDir(), "history")
}

func newHistoryStore(rootDir string) *historyStore {
	if rootDir == "" {
		rootDir = defaultHistoryDir()
	}
	return &historyStore{rootDir: rootDir}
}

func (h *historyStore) dirForPath(docPath string) string {
	sum := sha256.Sum256([]byte(strings.ToLower(strings.TrimSpace(docPath))))
	return filepath.Join(h.rootDir, hex.EncodeToString(sum[:8]))
}

func makeHistoryPreview(content string) string {
	clean := strings.Join(strings.Fields(content), " ")
	runes := []rune(clean)
	if len(runes) > 80 {
		return string(runes[:80]) + "…"
	}
	return string(runes)
}

func (h *historyStore) readMeta(dir string) []historyMetaItem {
	data, err := os.ReadFile(filepath.Join(dir, "meta.json"))
	if err != nil {
		return nil
	}
	var items []historyMetaItem
	if json.Unmarshal(data, &items) != nil {
		return nil
	}
	return items
}

func (h *historyStore) writeMeta(dir string, items []historyMetaItem) error {
	data, err := json.Marshal(items)
	if err != nil {
		return err
	}
	tmp := filepath.Join(dir, "meta.json.tmp")
	if err := os.WriteFile(tmp, data, 0644); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, "meta.json"))
}

// Record saves a snapshot of content unless identical to the most recent snapshot.
func (h *historyStore) Record(docPath string, content string) {
	trimmed := strings.TrimSpace(content)
	if strings.TrimSpace(docPath) == "" || trimmed == "" || len(content) > maxHistoryDocBytes {
		return
	}
	if !utf8.ValidString(content) {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()

	dir := h.dirForPath(docPath)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return
	}
	items := h.readMeta(dir)
	if len(items) > 0 {
		if prev, err := os.ReadFile(filepath.Join(dir, items[0].ID+".md")); err == nil && bytes.Equal(prev, []byte(content)) {
			return
		}
	}

	now := time.Now()
	id := now.Format("20060102-150405")
	for i := 2; ; i++ {
		if _, err := os.Stat(filepath.Join(dir, id+".md")); os.IsNotExist(err) {
			break
		}
		id = now.Format("20060102-150405") + "-" + itoa(i)
	}
	if err := os.WriteFile(filepath.Join(dir, id+".md"), []byte(content), 0600); err != nil {
		return
	}
	_ = os.WriteFile(filepath.Join(dir, "name.txt"), []byte(docPath), 0600)

	item := historyMetaItem{
		ID:        id,
		CreatedAt: now.Format("2006-01-02 15:04:05"),
		Size:      len(content),
		Preview:   makeHistoryPreview(content),
	}
	items = append([]historyMetaItem{item}, items...)
	if len(items) > maxHistorySnapshots {
		for _, old := range items[maxHistorySnapshots:] {
			_ = os.Remove(filepath.Join(dir, old.ID+".md"))
		}
		items = items[:maxHistorySnapshots]
	}
	_ = h.writeMeta(dir, items)
}

func (h *historyStore) List(docPath string) []historyMetaItem {
	h.mu.Lock()
	defer h.mu.Unlock()
	dir := h.dirForPath(docPath)
	items := h.readMeta(dir)
	out := make([]historyMetaItem, 0, len(items))
	for _, it := range items {
		if _, err := os.Stat(filepath.Join(dir, it.ID+".md")); err == nil {
			out = append(out, it)
		}
	}
	return out
}

// UpdateMeta updates the note and/or hidden flag of one snapshot metadata entry.
func (h *historyStore) UpdateMeta(docPath, id string, note *string, hidden *bool) (historyMetaItem, error) {
	if !historyIDPattern.MatchString(id) {
		return historyMetaItem{}, errors.New("历史版本编号无效")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	dir := h.dirForPath(docPath)
	items := h.readMeta(dir)
	for i := range items {
		if items[i].ID != id {
			continue
		}
		if note != nil {
			items[i].Note = cleanHistoryNote(*note)
		}
		if hidden != nil {
			items[i].Hidden = *hidden
		}
		if err := h.writeMeta(dir, items); err != nil {
			return historyMetaItem{}, errors.New("保存历史元数据失败")
		}
		return items[i], nil
	}
	return historyMetaItem{}, errors.New("未找到对应历史版本")
}

func (h *historyStore) Get(docPath, id string) (string, error) {
	if !historyIDPattern.MatchString(id) {
		return "", errors.New("历史版本编号无效")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	data, err := os.ReadFile(filepath.Join(h.dirForPath(docPath), id+".md"))
	if err != nil {
		return "", errors.New("该历史版本已不存在")
	}
	return string(data), nil
}

func itoa(n int) string { return strconv.Itoa(n) }
