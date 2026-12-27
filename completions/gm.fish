
# Dynamic completion of the recipient of `gm new`: contact names and numbers from
# `gm contacts --complete` (value<TAB>description lines, fish shows the description).
function __gm_new_recipient
    set -l tokens (commandline -opc)
    set -l new_index 0
    set -l i 0
    for word in $tokens
        set i (math $i + 1)
        test "$word" = new; and set new_index $i
    end
    test $new_index -gt 0; or return 1
    # Only the first positional argument after `new` is the recipient: skip options and the
    # value of the one shared flag that takes one (`--profile`).
    set -l positionals 0
    set -l skip_value 0
    set i $new_index
    while test $i -lt (count $tokens)
        set i (math $i + 1)
        set -l word $tokens[$i]
        if test $skip_value -eq 1
            set skip_value 0
            continue
        end
        if string match -q --regex -- '--(profile|completions|log-level)' "$word"
            set skip_value 1
            continue
        end
        string match -q -- '-*' $word; and continue
        set positionals (math $positionals + 1)
    end
    test $positionals -eq 0; or return 1
    set -l current (commandline -ct)
    string match -q -- '-*' $current; and return 1
    command "$tokens[1]" contacts --complete "$current" 2>/dev/null
end
complete -c gm -n '__fish_seen_subcommand_from new' -f -a '(__gm_new_recipient)'
