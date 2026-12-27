# Completes the recipient of `gm new`: contact names and numbers from `gm contacts --complete`.
# -U keeps every candidate the command returned (it matches names fuzzily, the shell would only
# compare the candidate's beginning with what was typed).
_gm_recipient() {
  local -a values displays
  local value description
  while IFS=$'\t' read -r value description; do
    [[ -n $value ]] || continue
    values+=("$value")
    displays+=("$value  -- $description")
  # `words` was shifted to the subcommand's arguments: the command word is the buffer's first.
  done < <(command "${${(z)BUFFER}[1]:-gm}" contacts --complete "$PREFIX" 2>/dev/null)
  _gm_recipient_done=1
  (( $#values )) && compadd -U -d displays -- "${values[@]}"
}

# The generated script only reaches `_gm_new` while no shared flag follows `new`
# (`gm new --headed <TAB>`); in that case complete the recipient from the whole buffer instead.
eval "$(declare -f _gm | sed '1s/^_gm /_gm_static /')"
_gm() {
  local _gm_recipient_done=0
  _gm_static "$@"
  (( _gm_recipient_done )) && return 0
  [[ -n $PREFIX && $PREFIX != -* ]] || return 0
  local -a buffer_words
  buffer_words=(${(z)BUFFER})
  local last=${#buffer_words}
  [[ "${buffer_words[last]}" == "$PREFIX" ]] || return 0
  [[ "${buffer_words[last - 1]}" != --profile && "${buffer_words[last - 1]}" != --completions && "${buffer_words[last - 1]}" != --log-level ]] || return 0
  local i new_index=0 n=0 skip_value=0 word
  for ((i = 1; i <= last; i++)); do
    [[ "${buffer_words[i]}" == new ]] && new_index=$i
  done
  (( new_index > 0 )) || return 0
  for ((i = new_index + 1; i < last; i++)); do
    word="${buffer_words[i]}"
    if (( skip_value )); then
      skip_value=0
    elif [[ "$word" == --profile || "$word" == --completions || "$word" == --log-level ]]; then
      skip_value=1
    elif [[ "$word" != -* ]]; then
      n=$((n + 1))
    fi
  done
  (( n == 0 )) && _gm_recipient
  return 0
}
