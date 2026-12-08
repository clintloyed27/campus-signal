#!/usr/bin/env bash
set -euo pipefail
app=/data/apps/campus-signal
image=${1:?Image required}
cd "$app"
test -r runtime.env
install -d -m 0700 -o 1000 -g 1000 storage

if CAMPUS_IMAGE="$image" docker compose -p campus-signal -f compose.next.yaml up -d --wait --wait-timeout 90; then
    mv compose.next.yaml compose.yaml
    printf '%s\n' "$image" > deployed-image.tmp
    mv deployed-image.tmp deployed-image
else
    if test -s deployed-image && test -s compose.yaml; then
        CAMPUS_IMAGE="$(cat deployed-image)" docker compose -p campus-signal -f compose.yaml up -d --wait --wait-timeout 90
    else
        CAMPUS_IMAGE="$image" docker compose -p campus-signal -f compose.next.yaml stop
    fi
    exit 1
fi
