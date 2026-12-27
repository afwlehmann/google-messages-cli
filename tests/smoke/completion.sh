#!/usr/bin/env bash
# Integration test of the shell completion: drives real interactive bash, zsh and fish with vhs,
# loads the completion script built by completions/generate.sh and checks the screen for fixed
# keywords. Contacts are fictional (a command printing three lines), nothing touches the account
# or the browser. Opt-in, needs vhs and the three shells:
#
#   nix shell nixpkgs#vhs nixpkgs#coreutils nixpkgs#bashInteractive nixpkgs#zsh nixpkgs#fish \
#     -c env GM_BIN=result/bin/gm tests/smoke/completion.sh [bash|zsh|fish]...
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
GM_BIN="$(realpath "${GM_BIN:-result/bin/gm}")"
shells=("$@")
[ "${#shells[@]}" -gt 0 ] || shells=(bash zsh fish)

work="$(mktemp -d)"
# GM_KEEP=1 keeps the recordings (fictional contacts only) for debugging a failure.
if [ -z "${GM_KEEP:-}" ]; then trap 'rm -rf "$work"' EXIT; else echo "keeping $work" >&2; fi

cat > "$work/contacts.sh" <<'EOF'
printf '%s\t%s\n' 'Alice Test' '+493023125000'
printf '%s\t%s\n' 'Albert Beispiel' '+491701234567'
printf '%s\t%s\n' 'Bob Muster' '+441234567890'
printf '%s\t%s\n' 'Carla Unique' '+4915112345678'
EOF
export GOOGLE_MESSAGES_CONTACTS_COMMAND="sh $work/contacts.sh"
# Never read the user's real configuration or profile.
export XDG_CONFIG_HOME="$work/config"

failures=0
for shell in "${shells[@]}"; do
  "$repo/completions/generate.sh" "$GM_BIN" "$shell" > "$work/gm.$shell"
  path_line="export PATH=$(dirname "$GM_BIN"):\$PATH"
  case "$shell" in
    bash)
      printf '%s\nPS1="$ "\nsource %s\n' "$path_line" "$work/gm.bash" > "$work/bashrc"
      export GM_START="exec bash --rcfile $work/bashrc -i"
      ;;
    zsh)
      printf '%s\nPS1="$ "\nautoload -Uz compinit && compinit -u\nsource %s\n' \
        "$path_line" "$work/gm.zsh" > "$work/.zshrc"
      export GM_START="exec env ZDOTDIR=$work zsh -i"
      ;;
    fish)
      printf 'set -gx PATH %s $PATH\nsource %s\nfunction fish_prompt\n    echo -n "\$ "\nend\n' \
        "$(dirname "$GM_BIN")" "$work/gm.fish" > "$work/init.fish"
      export GM_START="exec fish --no-config -C 'source $work/init.fish'"
      ;;
  esac

  out="$work/out-$shell"
  mkdir -p "$out"
  # A wedged terminal must fail the test, not hang it.
  (cd "$out" && timeout 120 vhs "$here/completion.tape" > /dev/null 2>&1) || {
    echo "FAIL [$shell]: vhs did not finish" >&2
    failures=$((failures + 1))
    continue
  }
  screen="$out/completion.txt"

  expect() {
    if ! grep -qF -- "$1" "$screen"; then
      echo "FAIL [$shell]: missing '$1' ($2)" >&2
      failures=$((failures + 1))
    fi
  }
  expect 'gm list' 'subcommands are completed (generated part)'
  # the shells quote differently: Carla\ Unique (bash, zsh) or 'Carla Unique' (fish)
  if ! grep -qF -e 'gm new Carla\ Unique' -e "gm new 'Carla Unique'" "$screen"; then
    echo "FAIL [$shell]: missing the completed, quoted name (a unique contact name is completed)" >&2
    failures=$((failures + 1))
  fi
  # Flags before and after `new` must not hide the recipient completion.
  for line in 'gm --headed new' 'gm --profile /tmp/gm-no-profile new' 'gm new --headed'; do
    if ! grep -qF -e "${line} Carla\\ Unique" -e "${line} 'Carla Unique'" "$screen"; then
      echo "FAIL [$shell]: missing the completed name after '$line'" >&2
      failures=$((failures + 1))
    fi
  done
  expect 'Alice' 'several matches: first one is offered'
  expect 'Albert' 'several matches: second one is offered'
  expect '+493023125000' 'numbers are offered for a digit query'
  expect 'NEW chat with +441234567890 ("Bob Muster" from your address book)' \
    'the name resolves to the number (dry run)'
  echo "completion [$shell]: done"
done

if [ "$failures" -ne 0 ]; then
  exit 1
fi
echo "Completion integration test passed (${shells[*]})"
