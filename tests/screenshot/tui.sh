#!/usr/bin/env bash
# Regenerates assets/tui.png: the real TUI view (src/tui/run.tsx) rendered by
# tests/screenshot/tui-demo.mjs with a hardcoded, purely fictional dataset (Docker-style random
# container names). No browser, no account, no profile, no network: the screenshot can never
# contain real messages or contacts. The logo is superimposed in a second step (see below).
# All tools come from the flake dev shell (vhs, ffmpeg, librsvg):
#
#   nix develop -c npm run build
#   nix develop -c tests/screenshot/tui.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"

if [ ! -f "$repo/dist/tui/run.js" ]; then
  echo "dist/ is missing: run 'nix develop -c npm run build' first" >&2
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

(cd "$repo" && vhs "$here/tui.tape" >/dev/null)
test -s "$repo/assets/tui.png"

# Rasterize the logo and superimpose it at the lower right corner, overlapping the screenshot's
# edge by 50%: the canvas is enlarged by half the logo's size on the right and at the bottom, the
# added background stays transparent, so the logo's outer half sits on transparency instead of
# being cut off. rsvg-convert rasterizes the SVG; ffprobe/ffmpeg measure and composite.
rsvg-convert -w 192 "$repo/assets/logo.svg" > "$tmp/logo.png"
IFS=, read -r w h < <(ffprobe -v error -select_streams v:0 \
  -show_entries stream=width,height -of csv=p=0 "$repo/assets/tui.png")
ffmpeg -y -loglevel error \
  -i "$repo/assets/tui.png" -i "$tmp/logo.png" \
  -filter_complex "[0]format=rgba,pad=$((w + 96)):$((h + 96)):0:0:color=black@0.0[base];[base][1]overlay=main_w-overlay_w:main_h-overlay_h,format=rgba" \
  -frames:v 1 "$tmp/tui.png"
mv "$tmp/tui.png" "$repo/assets/tui.png"

echo "wrote $repo/assets/tui.png"
