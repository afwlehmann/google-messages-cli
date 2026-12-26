
# Dynamic completion of the recipient of `gm new`: contact names and numbers from
# `gm contacts --complete` (value<TAB>description lines, fish shows the description).
function __gm_new_recipient
    set -l tokens (commandline -opc)
    # tokens are `gm new ...`: only the first argument after `new` is the recipient
    test (count (string match -v -- '-*' $tokens)) -eq 2; or return 1
    set -l current (commandline -ct)
    string match -q -- '-*' $current; and return 1
    command $tokens[1] contacts --complete $current 2>/dev/null
end
complete -c gm -n '__fish_seen_subcommand_from new' -f -a '(__gm_new_recipient)'
