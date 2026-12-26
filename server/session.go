package server

import (
	"bytes"
	"os"
	"path/filepath"
	"sync"

	"go-md-reader/paths"
)

const maxSessionBytes = 512 << 10

// sessionStore persists the frontend tab/view session as a single JSON blob.
type sessionStore struct {
	mu       sync.Mutex
	filePath string
}

func defaultSessionPath() string {
	return filepath.Join(paths.DataDir(), "session.json")
}

func newSessionStore(filePath string) *sessionStore {
	if filePath == "" {
		filePath = defaultSessionPath()
	}
	return &sessionStore{filePath: filePath}
}

// Save atomically writes the session payload, bounded to 512 KB.
// Empty or JSON null payloads clear the persisted session.
func (s *sessionStore) Save(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return s.Clear()
	}
	if len(data) > maxSessionBytes {
		return errSessionTooLarge
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(s.filePath), 0755); err != nil {
		return err
	}
	tmp := s.filePath + ".tmp"
	if err := os.WriteFile(tmp, data, 0600); err != nil {
		return err
	}
	if err := os.Rename(tmp, s.filePath); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

// Load returns the persisted session payload if present.
func (s *sessionStore) Load() ([]byte, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := os.ReadFile(s.filePath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, false, nil
		}
		return nil, false, err
	}
	return data, true, nil
}

// Clear removes the persisted session file.
func (s *sessionStore) Clear() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.Remove(s.filePath); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

type sessionError string

func (e sessionError) Error() string { return string(e) }

const errSessionTooLarge sessionError = "会话数据超出大小限制"
