#!/bin/sh
set -eu
cd "$(dirname "$0")"
GO=${GO:-go}
"$GO" test ./...
GOOS=js GOARCH=wasm CGO_ENABLED=0 "$GO" build -trimpath -buildvcs=false -ldflags="-s -w" -o profile.wasm .
cp "$("$GO" env GOROOT)/lib/wasm/wasm_exec.js" wasm_exec.js
