
# Dynamic completion of the recipient of `gm new` (contact names and numbers from
# `gm contacts --complete`): wraps the generated, static _gm_new.
eval "$(declare -f _gm_new | sed '1s/^_gm_new /_gm_new_static /')"
_gm_new()
{
  _gm_new_static "$@"
  local cur="${COMP_WORDS[COMP_CWORD]}"
  [[ "$cur" == -* ]] && return
  cur="${cur#[\"\']}"
  # Only the first positional argument after `new` is the recipient: skip options and the
  # value of the one shared flag that takes one (`--profile`).
  local i new_index=-1
  for ((i = 0; i <= COMP_CWORD; i++)); do
    [[ "${COMP_WORDS[i]}" == new ]] && new_index=$i
  done
  ((new_index >= 0)) || return
  local n=0 skip_value=0
  for ((i = new_index + 1; i < COMP_CWORD; i++)); do
    if ((skip_value)); then
      skip_value=0
    elif [[ "${COMP_WORDS[i]}" == --profile || "${COMP_WORDS[i]}" == --completions || "${COMP_WORDS[i]}" == --log-level ]]; then
      skip_value=1
    elif [[ "${COMP_WORDS[i]}" != -* ]]; then
      n=$((n + 1))
    fi
  done
  ((n == 0)) || return
  local value description
  COMPREPLY=()
  while IFS=$'\t' read -r value description; do
    [[ -n "$value" ]] && COMPREPLY+=("$(printf '%q' "$value")")
  done < <("${COMP_WORDS[0]}" contacts --complete "$cur" 2>/dev/null)
}
