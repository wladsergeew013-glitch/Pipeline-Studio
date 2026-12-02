#!/bin/sh
set -eu
app_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
unset ELECTRON_RUN_AS_NODE
exec "$app_dir/pipeline-studio" "$@"
