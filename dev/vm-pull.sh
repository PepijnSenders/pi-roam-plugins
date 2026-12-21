#!/bin/bash
# Copy one file or folder from the remote copy of this repository back here (never node_modules).
# Usage: dev/vm-pull.sh <relative path>     Settings: dev/local.env, see dev/vm-run.sh.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck disable=SC1091
. "$HERE/dev/local.env"
read -r -a SSH <<<"$PI_DEV_SSH"
AS="${PI_DEV_AS:-}"
"${SSH[@]}" "$AS tar -C $PI_DEV_DIR --exclude=node_modules -cf - '$1'" </dev/null | tar -C "$HERE" -xf -
