Output "tui-smoke.txt"
Set Shell "bash"
Set Width 1300
Set Height 700
Set FontSize 14

# $GM_BIN is set by tests/smoke/tui.sh. Nothing below ever presses y, so nothing is sent.
Type "$GM_BIN tui --take-over --limit 20"
Enter
Sleep 70s

# R: write into the selected chat, review, then cancel with n.
Type "R"
Sleep 1s
Type "Hallo Test"
Sleep 1s
Enter
Sleep 2s
Type "n"
Sleep 2s

# i: new chat. Number, text, review (fictional number), then cancel with Escape.
Type "i"
Sleep 1s
Type "+49 30 23125000"
Sleep 1s
Enter
Sleep 1s
Type "Hallo Neu"
Sleep 1s
Enter
Sleep 2s
Escape
Sleep 2s

# i with a name instead of a number must be refused (the prompt stays open).
Type "i"
Sleep 1s
Type "Alice"
Enter
Sleep 2s
Escape
Sleep 1s

# the help screen lists the new keys
Type "?"
Sleep 2s
Escape
Sleep 1s
Type "q"
Sleep 2s
