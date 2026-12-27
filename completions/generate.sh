#!/usr/bin/env bash
# Print the completion script of `gm` for one shell: the script gm generates itself (so
# subcommands and flags never drift) plus dynamic completion of the recipient of `gm new` from the
# user's address book (`gm contacts --complete`). Used by the Nix package and the VHS tests.
#
#   generate.sh <path-to-gm> <bash|zsh|fish>
set -euo pipefail

gm_bin="${1:?usage: generate.sh <path-to-gm> <bash|zsh|fish>}"
shell="${2:?usage: generate.sh <path-to-gm> <bash|zsh|fish>}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

script="$("$gm_bin" --completions "$shell")"

case "$shell" in
  bash | fish)
    printf '%s\n' "$script"
    cat "$here/gm.$shell"
    ;;
  zsh)
    # The first positional argument of `gm new` becomes the contact completion.
    patched="${script/"':number-or-name:'"/"':contact or number:_gm_recipient'"}"
    marker='# Handle both direct invocation and autoload'
    if [[ "$patched" == "$script" || "$patched" != *"$marker"* ]]; then
      echo "generate.sh: the zsh script of gm has a new shape, update completions/generate.sh" >&2
      exit 1
    fi
    printf '%s\n' "${patched%%"$marker"*}"
    cat "$here/gm.zsh"
    printf '\n%s\n' "$marker${patched#*"$marker"}"
    ;;
  *)
    echo "generate.sh: unsupported shell: $shell" >&2
    exit 2
    ;;
esac
