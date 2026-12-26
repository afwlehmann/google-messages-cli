
# Dynamic completion of the recipient of `gm new` (contact names and numbers from
# `gm contacts --complete`): wraps the generated, static _gm_new.
eval "$(declare -f _gm_new | sed '1s/^_gm_new /_gm_new_static /')"
_gm_new()
{
  _gm_new_static "$@"
  local cur="${COMP_WORDS[COMP_CWORD]}"
  [[ "$cur" == -* ]] && return
  cur="${cur#[\"\']}"
  # Only the first argument after `new` is the recipient.
  local i n=0
  for ((i = 2; i < COMP_CWORD; i++)); do
    [[ "${COMP_WORDS[i]}" == -* ]] || n=$((n + 1))
  done
  ((n == 0)) || return
  local value description
  COMPREPLY=()
  while IFS=$'\t' read -r value description; do
    [[ -n "$value" ]] && COMPREPLY+=("$(printf '%q' "$value")")
  done < <("${COMP_WORDS[0]}" contacts --complete "$cur" 2>/dev/null)
}
