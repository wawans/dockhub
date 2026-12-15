package redactor

import (
	"bytes"
	"encoding/base64"
	"net/url"
	"strings"
	"sync"
	"testing"
)

func TestScrubRawURLEncodedAndBase64(t *testing.T) {
	secret := "s3cr3t/pa$$+key=2026"
	r := New(secret)

	input := strings.Join([]string{
		"DB_PASSWORD=" + secret,
		"url=" + url.QueryEscape(secret),
		"b64=" + base64.StdEncoding.EncodeToString([]byte(secret)),
	}, " | ")

	got := r.Scrub(input)
	if strings.Contains(got, secret) {
		t.Fatalf("raw secret leaked in %q", got)
	}
	if strings.Count(got, Placeholder) != 3 {
		t.Fatalf("expected 3 redactions, got %q", got)
	}
}

func TestWrapWriterAndConcurrency(t *testing.T) {
	r := New("initial-secret-token")
	var buf bytes.Buffer
	var mu sync.Mutex

	w := r.WrapWriter(lockedWriter{mu: &mu, dst: &buf})

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			r.Register("concurrent-secret-9999")
			_, _ = w.Write([]byte("token=initial-secret-token other=concurrent-secret-9999\n"))
		}()
	}
	wg.Wait()

	out := buf.String()
	if strings.Contains(out, "initial-secret-token") || strings.Contains(out, "concurrent-secret-9999") {
		t.Fatalf("secret leaked during concurrent scrubbing: %q", out)
	}
}

type lockedWriter struct {
	mu  *sync.Mutex
	dst *bytes.Buffer
}

func (l lockedWriter) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.dst.Write(p)
}
