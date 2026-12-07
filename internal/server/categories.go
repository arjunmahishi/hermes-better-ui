package server

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

type category struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type categoryData struct {
	Categories []category        `json:"categories"`
	Sessions   map[string]string `json:"sessions"`
}

type categoryStore struct {
	mu   sync.Mutex
	path string
}

func newCategoryStore(home string) *categoryStore {
	return &categoryStore{path: filepath.Join(home, "ui-categories.json")}
}

func (s *categoryStore) read() (categoryData, error) {
	b, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return categoryData{Categories: []category{}, Sessions: map[string]string{}}, nil
	}
	if err != nil {
		return categoryData{}, err
	}
	var d categoryData
	if err := json.Unmarshal(b, &d); err != nil {
		return categoryData{}, err
	}
	if d.Categories == nil {
		d.Categories = []category{}
	}
	if d.Sessions == nil {
		d.Sessions = map[string]string{}
	}
	return d, nil
}

func (s *categoryStore) write(d categoryData) error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(d, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, append(b, '\n'), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

func (s *categoryStore) serveHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		s.mu.Lock()
		d, err := s.read()
		s.mu.Unlock()
		if err != nil {
			http.Error(w, "read categories: "+err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(d)

	case http.MethodPut:
		var in categoryData
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&in); err != nil {
			http.Error(w, "invalid json", http.StatusBadRequest)
			return
		}
		valid := make(map[string]bool, len(in.Categories))
		out := categoryData{
			Categories: make([]category, 0, len(in.Categories)),
			Sessions:   map[string]string{},
		}
		for _, c := range in.Categories {
			id, name := strings.TrimSpace(c.ID), strings.TrimSpace(c.Name)
			if id == "" || name == "" || valid[id] {
				continue
			}
			valid[id] = true
			out.Categories = append(out.Categories, category{ID: id, Name: name})
		}
		for sid, cid := range in.Sessions {
			if sid != "" && valid[cid] {
				out.Sessions[sid] = cid
			}
		}
		s.mu.Lock()
		err := s.write(out)
		s.mu.Unlock()
		if err != nil {
			http.Error(w, "save categories: "+err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(out)

	default:
		w.Header().Set("Allow", "GET, PUT")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}
