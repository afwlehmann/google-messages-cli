# Completes the recipient of `gm new`: contact names and numbers from `gm contacts --complete`.
# -U keeps every candidate the command returned (it matches names fuzzily, the shell would only
# compare the candidate's beginning with what was typed).
_gm_contacts() {
  local -a values displays
  local value description
  while IFS=$'\t' read -r value description; do
    [[ -n $value ]] || continue
    values+=("$value")
    displays+=("$value  -- $description")
  # `words` was shifted to the subcommand's arguments: the command word is the buffer's first.
  done < <(command "${${(z)BUFFER}[1]:-gm}" contacts --complete "$PREFIX" 2>/dev/null)
  (( $#values )) && compadd -U -d displays -- "${values[@]}"
}
