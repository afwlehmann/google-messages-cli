Output "/tmp/gm-tui-demo.gif"
Set Shell "bash"
Set Columns 110
Set Rows 24
Set FontSize 14
Set Padding 0
Set CursorBlink false

# $GM_START is not used here: the demo (tests/screenshot/tui-demo.mjs) renders the TUI view with
# hardcoded fictional data and exits by itself; the screenshot is taken while it is on screen.
Hide
Type "node tests/screenshot/tui-demo.mjs"
Enter
Show

Wait+Screen /quirky-wiles/
Sleep 1s
Screenshot assets/tui.png
Sleep 3s
