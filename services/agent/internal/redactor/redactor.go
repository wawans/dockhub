// Package redactor scrubs registered secret values from logs and streaming outputs.
package redactor

import (
	"encoding/base64"
	"io"
	"net/url"
	"sort"
	"strings"
	"sync"
)

// Placeholder replaces every matched secret value.
const Placeholder = "***REDACTED***"

// Redactor stores sensitive strings and replaces them (including URL/Base64 variants) in log streams.
type Redactor struct {
	mu       sync.RWMutex
	secrets  map[string]struct{}
	replacer *strings.Replacer
}

// New creates an empty thread-safe secret Redactor.
func New(initial ...string) *Redactor {
	r := &Redactor{
		secrets: make(map[string]struct{}),
	}
	r.Register(initial...)
	return r
}

// Register adds one or more sensitive values (ignoring empty strings and short tokens < 4 chars).
func (r *Redactor) Register(values ...string) {
	r.mu.Lock()
	defer r.mu.Unlock()

	changed := false
	for _, raw := range values {
		val := strings.TrimSpace(raw)
		if len(val) < 4 {
			continue
		}
		candidates := []string{
			val,
			url.QueryEscape(val),
			base64.StdEncoding.EncodeToString([]byte(val)),
		}
		for _, c := range candidates {
			if len(c) < 4 {
				continue
			}
			if _, exists := r.secrets[c]; !exists {
				r.secrets[c] = struct{}{}
				changed = true
			}
		}
	}

	if changed {
		r.rebuildLocked()
	}
}

func (r *Redactor) rebuildLocked() {
	if len(r.secrets) == 0 {
		r.replacer = nil
		return
	}
	// Replace longest secrets first to avoid partial match leaks.
	ordered := make([]string, 0, len(r.secrets))
	for s := range r.secrets {
		ordered = append(ordered, s)
	}
	sort.Slice(ordered, func(i, j int) bool {
		if len(ordered[i]) == len(ordered[j]) {
			return ordered[i] < ordered[j]
		}
		return len(ordered[i]) > len(ordered[j])
	})

	pairs := make([]string, 0, len(ordered)*2)
	for _, s := range ordered {
		pairs = append(pairs, s, Placeholder)
	}
	r.replacer = strings.NewReplacer(pairs...)
}

// Scrub replaces every registered secret in input with Placeholder.
func (r *Redactor) Scrub(input string) string {
	r.mu.RLock()
	rep := r.replacer
	r.mu.RUnlock()

	if rep == nil || input == "" {
		return input
	}
	return rep.Replace(input)
}

// ScrubBytes scrubs a byte slice and returns a new scrubbed byte slice.
func (r *Redactor) ScrubBytes(input []byte) []byte {
	return []byte(r.Scrub(string(input)))
}

// WrapWriter returns an io.Writer that scrubs all written output before forwarding to dst.
func (r *Redactor) WrapWriter(dst io.Writer) io.Writer {
	return &scrubWriter{redactor: r, dst: dst}
}

type scrubWriter struct {
	redactor *Redactor
	dst      io.Writer
}

func (w *scrubWriter) Write(p []byte) (int, error) {
	scrubbed := w.redactor.ScrubBytes(p)
	if _, err := w.dst.Write(scrubbed); err != nil {
		return 0, err
	}
	return len(p), nil
}
