#!/bin/bash
# Copy this repository to a development machine and run a command there.
# For when the machine you edit on has no Node 26 or no built checkout of earendil-works/pi.
# Usage: dev/vm-run.sh '<shell command, run in the remote copy of this repository>'
# Settings come from dev/local.env (not committed), see dev/README.md:
#   PI_DEV_SSH   how to reach the machine, e.g. "ssh dev@devbox"
#   PI_DEV_AS    optional prefix that runs a command as the development user there, e.g. "sudo -u pi -H"
#   PI_DEV_DIR   the remote copy of this repository, e.g. /home/pi/dev/atlas-pi-plugins
#   PI_DEV_PATH  PATH for the command; Node 26 must be on it
# Files the command creates remotely (node_modules, lock files) stay there; dev/vm-pull.sh <path> copies one back.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck disable=SC1091
. "$HERE/dev/local.env"
read -r -a SSH <<<"$PI_DEV_SSH"
AS="${PI_DEV_AS:-}"
tar -C "$HERE" --exclude=.git --exclude=node_modules --exclude=local.env -cf - . |
	"${SSH[@]}" "$AS sh -c 'mkdir -p $PI_DEV_DIR && tar -C $PI_DEV_DIR -xf -'"
printf '%s\n' "$1" | "${SSH[@]}" "$AS env PATH=$PI_DEV_PATH bash -c 'cd $PI_DEV_DIR && bash -s'"
