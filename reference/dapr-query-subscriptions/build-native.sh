#!/usr/bin/env bash
set -euo pipefail
# Do not alter or package the supplied Embedded source checkout.
test "$#" = 2 || { echo "Usage: $0 <Dapr Embedded source> <new work directory>" >&2; exit 2; }
source_dir="$(cd "$1" && pwd)"
here="$(cd "$(dirname "$0")" && pwd)"
grep -q 'github.com/dapr/dapr v1.17.2' "$source_dir/go.mod"
grep -q 'github.com/dapr/components-contrib v1.17.2' "$source_dir/go.mod"
mkdir "$2"
work="$(cd "$2" && pwd)"
mkdir "$work/source"
cp "$source_dir/go.mod" "$source_dir/go.sum" "$work/source/"
cp -a "$source_dir/pkg" "$work/source/pkg"
mkdir -p "$work/source/cmd/pac-realtime"
cp "$here/main.go" "$work/source/cmd/pac-realtime/main.go"
python3 - "$work/source/pkg/embedded/embedded.go" <<'PY'
from pathlib import Path
import re,sys
p=Path(sys.argv[1])
s=p.read_text()
# Some Embedded wrappers don't pass upstream defaults into runtime.Config.
# With v1.17.2's zero values the gRPC header list is zero and no stream works.
start='rtCfg := &runtime.Config{'
a=s.index(start);b=s.index('\n\t}',a)
chunk=s[a:b]
for field,default in [('MaxRequestSize','DefaultMaxRequestBodySize'),('ReadBufferSize','DefaultReadBufferSize')]:
    if not re.search(r'\b'+field+r'\s*:',chunk):
        chunk=chunk.replace(start,start+'\n\t\t'+field+': runtime.'+default+',')
p.write_text(s[:a]+chunk+s[b:])
PY
(
 cd "$work/source"
 gofmt -w pkg/embedded/embedded.go cmd/pac-realtime/main.go
 GOENV=off GOTOOLCHAIN=local CGO_ENABLED=0 GOMAXPROCS=2 go build -buildvcs=false -mod=readonly -p=2 -o "$work/dapr-query-broker" ./cmd/pac-realtime
)
