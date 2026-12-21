#!/usr/bin/env bash
# TUI smoke test: drives the real `gm tui` against the paired account with vhs and checks for
# fixed keywords only. Never presses `y`, so nothing is sent. Opt-in (needs a paired profile,
# takes over the Messages session, runs ~90 s): `GM_BIN=result/bin/gm tests/smoke/tui.sh`.
# The recording contains your chat list, so it lives in a temp dir that is always removed.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GM_BIN="$(realpath "${GM_BIN:-result/bin/gm}")"
export GM_BIN

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

(cd "$work" && vhs "$here/tui.tape" >/dev/null)

expect() {
  if ! grep -q -- "$1" "$work/tui-smoke.txt"; then
    echo "FAIL: missing '$1' ($2)" >&2
    failed=1
  fi
}
failed=0
expect 'message> ' 'R opens the compose prompt'
expect 'Cancelled, nothing sent' 'cancelling sends nothing'
expect 'number> ' 'I asks for a number'
expect 'NEW chat with +493023125000' 'I shows the normalized number for review'
expect 'Not an international phone number' 'I refuses names'
expect 'R reply: write into' 'help lists R'
expect 'I new chat' 'help lists I'

if [ "$failed" -ne 0 ]; then
  exit 1
fi
echo "TUI smoke test passed"
