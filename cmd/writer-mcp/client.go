package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"unicode"
)

// Client is a thin HTTP client to the writer.
type Client struct {
	base  string
	token string // sent as a bearer token when the writer has auth on; empty otherwise
	httpc *http.Client
}

// statusError is a non-2xx answer. It keeps the status so a caller can tell a
// missing document (404) from a failure it must not paper over.
type statusError struct {
	method, path string
	status       string
	code         int
	body         string
}

func (e *statusError) Error() string {
	return fmt.Sprintf("%s %s: %s: %s", e.method, e.path, e.status, e.body)
}

// do issues the request and decodes into out. Every non-2xx becomes an error
// carrying the status and the body, because the failure this whole command
// exists to prevent is a broken call that looks like an empty answer.
func (c *Client) do(ctx context.Context, method, path string, body any, out any) error {
	var rdr io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return fmt.Errorf("encoding request: %w", err)
		}
		rdr = bytes.NewReader(encoded)
	}

	req, err := http.NewRequestWithContext(ctx, method, c.base+path, rdr)
	if err != nil {
		return fmt.Errorf("building request: %w", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}

	resp, err := c.httpc.Do(req)
	if err != nil {
		return fmt.Errorf("the writer is unreachable at %s (%w) — this is not an empty result", c.base, err)
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return fmt.Errorf("reading response: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return &statusError{method: method, path: path, status: resp.Status, code: resp.StatusCode,
			body: strings.TrimSpace(string(raw))}
	}
	if out == nil {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("the writer answered %s but the body did not match the expected shape (%w): %s",
			resp.Status, err, truncate(string(raw), 200))
	}
	return nil
}

// isNotFound reports whether err is the writer answering 404.
func isNotFound(err error) bool {
	var se *statusError
	return errors.As(err, &se) && se.code == http.StatusNotFound
}

// isDeleted reports whether err is the writer saying the document is deleted (410).
func isDeleted(err error) bool {
	var se *statusError
	return errors.As(err, &se) && se.code == http.StatusGone
}

// cleanPath normalises a path as the writer's norm does, so a leading slash or
// stray spaces is not an error the model has to learn about by trial, and what
// is compared here is the name the writer stores: each part stripped, and the
// empty, "." and ".." ones dropped.
func cleanPath(p string) (string, error) {
	var parts []string
	for _, part := range strings.Split(p, "/") {
		if part = strings.TrimFunc(part, isSpace); part != "" && part != "." && part != ".." {
			parts = append(parts, part)
		}
	}
	if len(parts) == 0 {
		return "", fmt.Errorf("path is required")
	}
	return strings.Join(parts, "/"), nil
}

// isSpace is what Python's str.strip takes off.
func isSpace(r rune) bool { return unicode.IsSpace(r) || r >= 0x1c && r <= 0x1f }

func query(path string, kv map[string]string) string {
	v := url.Values{}
	for k, val := range kv {
		v.Set(k, val)
	}
	return path + "?" + v.Encode()
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}
