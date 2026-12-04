#!/bin/sh
set -eu
cd "$(dirname "$0")"
: "${ELECTRON:=electron}"
: "${PAC_DAPR_BROWSER_RUN:=$(mktemp -d "${TMPDIR:-/tmp}/pac-browser-proof.XXXXXX")}"
mkdir -p "$PAC_DAPR_BROWSER_RUN/config" "$PAC_DAPR_BROWSER_RUN/cache" "$PAC_DAPR_BROWSER_RUN/data" "$PAC_DAPR_BROWSER_RUN/runtime"
chmod 700 "$PAC_DAPR_BROWSER_RUN/runtime"
export XDG_CONFIG_HOME="$PAC_DAPR_BROWSER_RUN/config"
export XDG_CACHE_HOME="$PAC_DAPR_BROWSER_RUN/cache"
export XDG_DATA_HOME="$PAC_DAPR_BROWSER_RUN/data"
export XDG_RUNTIME_DIR="$PAC_DAPR_BROWSER_RUN/runtime"
export PAC_DAPR_RECEIPT="${PAC_DAPR_RECEIPT:-$PAC_DAPR_BROWSER_RUN/receipt.json}"
printf 'Evidence folder: %s\n' "$PAC_DAPR_BROWSER_RUN"
exec "$ELECTRON" --user-data-dir="$PAC_DAPR_BROWSER_RUN/chromium" --ozone-platform=headless --disable-gpu "$PWD/browser-test.mjs"
