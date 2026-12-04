package main

import "testing"

func TestProfile(t *testing.T) {
	for _, tc := range []struct {
		method, path, body string
		status             int
		op                 string
	}{
		{"GET", "/v1.0/healthz", "", 204, ""},
		{"GET", "/v1.0/state/local/key", "", 0, "get"},
		{"DELETE", "/v1.0/state/local/key", "", 0, "delete"},
		{"POST", "/v1.0/state/local", `[{"key":"k","value":null}]`, 0, "put"},
		{"POST", "/v1.0/state/local", `[{"key":"k","value":1,"etag":"old"}]`, 400, ""},
		{"POST", "/v1.0/state/local", `[{"key":"k","value":1},{"key":"k","value":2}]`, 400, ""},
		{"GET", "/v1.0/state/local/key?metadata.foo=bar", "", 400, ""},
		{"GET", "/v1.0/state/local/../key", "", 400, ""},
		{"GET", "/v1.0/state/postgres/key", "", 403, ""},
		{"GET", "/v1.0/secrets/local/token", "", 403, ""},
		{"POST", "/v1.0/invoke/remote/method/foo", "", 403, ""},
		{"POST", "/v1.0/bindings/remote", "", 403, ""},
		{"POST", "/v1.0/publish/remote/topic", "", 403, ""},
		{"GET", "http://127.0.0.1:3500/v1.0/healthz", "", 403, ""},
		{"PUT", "/v1.0/state/local/key", "", 405, ""},
	} {
		got := route(tc.method, tc.path, tc.body)
		if got.Status != tc.status || got.Op != tc.op {
			t.Errorf("%+v => %+v", tc, got)
		}
	}
}
