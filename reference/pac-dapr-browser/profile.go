package main

import (
	"encoding/json"
	"regexp"
	"strings"
)

type item struct {
	Key   string          `json:"key"`
	Value json.RawMessage `json:"value"`
}
type storageItem struct {
	Key  string `json:"key"`
	JSON string `json:"json"`
}
type command struct {
	Status int           `json:"status"`
	Body   string        `json:"body,omitempty"`
	Op     string        `json:"op,omitempty"`
	Key    string        `json:"key,omitempty"`
	Items  []storageItem `json:"items,omitempty"`
}

var keyPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$`)

func deny(status int, code string) command {
	b, _ := json.Marshal(map[string]string{"errorCode": code})
	return command{Status: status, Body: string(b)}
}
func route(method, path, body string) command {
	if path == "/v1.0/healthz" && method == "GET" {
		return command{Status: 204}
	}
	const store = "/v1.0/state/local"
	if path != store && !strings.HasPrefix(path, store+"/") {
		return deny(403, "PAC_CAPABILITY_NOT_BROWSER_LOCAL")
	}
	if path == store && method == "POST" {
		if len(body) > 65536 {
			return deny(413, "PAC_BODY_TOO_LARGE")
		}
		var items []item
		if json.Unmarshal([]byte(body), &items) != nil || len(items) == 0 || len(items) > 32 {
			return deny(400, "PAC_INVALID_STATE_BATCH")
		}
		seen := map[string]bool{}
		for _, i := range items {
			if !keyPattern.MatchString(i.Key) || len(i.Value) == 0 || seen[i.Key] {
				return deny(400, "PAC_INVALID_STATE_BATCH")
			}
			seen[i.Key] = true
		}
		// Unsupported fields such as etag/metadata must not be silently ignored.
		var raw []map[string]json.RawMessage
		if json.Unmarshal([]byte(body), &raw) != nil {
			return deny(400, "PAC_INVALID_STATE_BATCH")
		}
		for _, i := range raw {
			if len(i) != 2 || i["key"] == nil || i["value"] == nil {
				return deny(400, "PAC_INVALID_STATE_BATCH")
			}
		}
		stored := make([]storageItem, 0, len(items))
		for _, i := range items {
			stored = append(stored, storageItem{Key: i.Key, JSON: string(i.Value)})
		}
		return command{Op: "put", Items: stored}
	}
	if path != store {
		key := strings.TrimPrefix(path, store+"/")
		if !keyPattern.MatchString(key) {
			return deny(400, "PAC_INVALID_STATE_KEY")
		}
		switch method {
		case "GET":
			return command{Op: "get", Key: key}
		case "DELETE":
			return command{Op: "delete", Key: key}
		}
	}
	return deny(405, "PAC_METHOD_NOT_ALLOWED")
}
