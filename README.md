# google-messages-cli

[![ci](https://github.com/afwlehmann/google-messages-cli/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/afwlehmann/google-messages-cli/actions/workflows/ci.yml?query=branch%3Amain)

**Unofficial:** this project is not affiliated with, endorsed by or sponsored by Google. "Google" and "Google Messages" are trademarks of Google LLC and are used here only to name the service this tool works with.

**No liability:** use this tool at your own risk. To the fullest extent permitted by law, the authors accept no liability for any loss or damage arising from its use, including lost or misdirected messages, deleted conversations, account restrictions or data loss. The software is provided "as is", without warranty of any kind; see [LICENSE](LICENSE).

![The `gm tui` terminal interface with a fictional conversation list and a fictional message thread](assets/tui.png)

CLI (`gm`), vim-style TUI (`gm tui`) and agent skill for [Google Messages for Web](https://messages.google.com/web). The tool lists, reads, searches, sends, deletes and archives your conversations — from the shell, interactively in the TUI or through an agent. Google Messages is end-to-end encrypted and has no API, so this drives the web client with Playwright. Google retired QR pairing (you now sign in with your Google account and confirm an emoji on your phone) and rejects sign-in in automation-controlled browsers. So the browser (installed Chrome/Chromium/Brave/Edge, or `GOOGLE_MESSAGES_CHROMIUM`) is always started as a plain process on a dedicated profile with a local debugging port (a random free port per start, discovered from the profile's `DevToolsActivePort` file; `GOOGLE_MESSAGES_PORT` pins a fixed one): you sign in by hand once, and Playwright only attaches over CDP.

## Be a Polite Client

Messages for web has no official API and Google may not welcome automation, even on your own account. `gm` therefore makes no attempt to disguise itself (no fingerprint spoofing or fake "human" input): sign-in is always manual, reads are read-only, destructive steps are paced, and it is meant for occasional personal use, not unattended or bulk runs. For SMS you can also work on the phone itself (adb / backup apps), which does not involve Google's web client at all.

## Usage

```sh
gm login   # opens a normal browser: sign in to Google, confirm the emoji on your phone, quit it
gm doctor  # check every selector against the live page (+ --record/--against skeletons)

gm inspect                  # print the live page structure, personal data redacted
gm inspect --delete-flow    # record the conversation delete menu/dialog, then cancel (deletes nothing)
gm inspect --message-flow   # same for a single message
gm inspect --compose-flow   # record the compose area and message menu (types and sends nothing)
gm inspect --new-chat-flow  # record the new-chat page (types only a fictional number, sends nothing)

gm list [--limit 30] [--unread]          # list conversations
gm read <id-or-name> [--limit 50]        # read the newest messages of a conversation
gm find "<query>" [--in <conversation>]  # search conversation names, latest messages, or one whole conversation

gm delete <conversation> --dry-run                                       # show what would be deleted
gm delete <conversation> --message <index> --dry-run                     # show the message and print its fingerprint
gm delete <conversation> --message <index> --yes --expect <fingerprint>  # delete one message, only if it is unchanged (64-bit fingerprint)

gm send <conversation> "<text>" --dry-run  # show what would be sent
gm send <conversation> "<text>" --yes      # exact id or name only; verifies the message appeared
gm new +491701234567 "<text>" --dry-run    # start a NEW chat: international number or exact address-book name
gm new +491701234567 "<text>" --yes        # no fuzzy search; verifies the message appeared
gm contacts [query...]                     # search your address book (see Completion)

gm export <conversation>... [--out file.json]  # archive exact chats (whole history) as JSON
gm export --all [--limit 200] [--messages N]   # archive every chat of the list

gm tui [--limit 200] [--sort newest|oldest|name|name-desc]  # vim-style terminal UI
gm serve [--keep-session]                                   # start the headless browser once and keep it running
gm stop                                                     # stop a running `gm serve`
```

`delete` moves a conversation to the trash ("Move to trash"); it only accepts an exact id or exact name, never a partial one. Several matches fail with `AmbiguousConversation` (use the id).

`export` writes `{format, version, exportedAt, conversations: [{id, name, timestamp, unread, messages: [{index, direction, sender, text, time}]}]}` (messages oldest first, `index` 0 = newest). The file is created with mode 0600 and never overwrites an existing one (default name `gm-export-<time>.json` in the current directory). There is no import. The archive holds your private messages in plain text: store it accordingly.

`find` works without the web client's search box (the current UI has none): without `--in` it matches conversation names and the latest message of up to 200 conversations; with `--in` it matches every one of the newest 500 messages of that conversation.

Global flags: `--json`, `--headed`, `--take-over`, `--debug`, `--profile <dir>` (default `~/.local/share/google-messages/profile`). `--debug` logs what the tool is doing (steps, selectors, timings, never message content) to stderr, or into a panel in the TUI. While the browser starts or a session wait runs, `gm` shows an in-place spinner line on stderr — only when stderr is an interactive terminal; piped output stays completely clean (`--debug` replaces the spinner with detailed logs). Env: `GOOGLE_MESSAGES_CHROMIUM` selects the browser executable (default: first installed of Chrome, Chromium, Brave, Edge; always use the same one for `login` and later runs); `GOOGLE_MESSAGES_NO_SANDBOX=1` disables the Chromium sandbox (off by default; only for containers that cannot run it); `GOOGLE_MESSAGES_PORT` pins a fixed debugging port (by default Chromium gets a random free port, discovered from the profile's `DevToolsActivePort` file).

### Keybindings

| Key                 | Action                                                        |
| ------------------- | ------------------------------------------------------------- |
| `j` / `k`           | move down / up                                                |
| `gg` / `G`          | top / bottom                                                  |
| `Ctrl-d` / `Ctrl-u` | half page down / up                                           |
| `l` / `Enter`       | open conversation                                             |
| `h` / `Esc`         | back (Esc also clears marks)                                  |
| `Tab`               | switch pane                                                   |
| `/`                 | find (`n` / `N` next / previous hit)                          |
| `Space`             | mark / unmark and move down                                   |
| `dd`                | delete marked items, else the current one (confirm with `y`)  |
| `R`                 | reply: write into the current conversation (confirm with `y`) |
| `i`                 | new chat by phone number (confirm with `y`)                   |
| `e` / `E`           | export marked or current conversation / all listed, as JSON   |
| `od` / `on`         | sort by date / name (`O` instead of `o` reverses)             |
| `r`                 | refresh                                                       |
| `:`                 | command line: `:q` `:find x` `:delete` `:refresh`             |
| `Y`                 | copy the logs (with `--debug`)                                |
| `?`                 | help                                                          |
| `q`                 | quit                                                          |

- **Multi-select:** `Space` marks/unmarks (✓) and moves down, `Esc` clears; `dd` deletes all marked items (or the current one) after one `y`. Batches run strictly one after the other and stop at the first failure. Only one browser operation runs at a time (other keys answer "Busy"). Conversations being deleted are shown orange (`…`) and cannot be opened; each one leaves the list as soon as it is gone, the rest lose the mark when the batch ends or fails. An empty thread (its last message was deleted) or an empty list is shown as such, not as an error.
- **Sorting (mutt style):** `od` date (newest first, the web client's order; pinned chats stay on top), `on` name A–Z; `O` instead of `o` reverses. The current order is shown at the right of the status line; `--sort` sets the initial one.
- **Reply (`R`):** type a message into the conversation under the cursor (or the open one), `Enter` shows the exact cleaned text and recipient in red, and only `y` sends it; anything else cancels. Afterwards the thread (or list) is re-read, also after a failed send, because an unverified message may still have gone out.
- **New chat (`i`):** asks for an international phone number (`+49…`, names are never searched), then the message, and confirms like `R`. Only a recipient that Messages for web offers as exactly that number is accepted; a suggested contact is never picked.
- **Export (`e` / `E`):** `e` archives the marked conversations (or the current one), `E` every listed conversation, into a new `gm-export-<time>.json` in the current directory (same format as `gm export`, never overwrites).
- **Debug (`gm --debug tui`):** a log panel under the status line (errors red). Click it, or press `Y`, to copy all logs to the clipboard. Mouse reporting is on then; select text with Shift+drag (Option+drag in iTerm2).

The TUI uses the whole terminal (alternate screen) and follows resizes.

## Completion

### Shell Completion

`gm` provides shell completion for bash, zsh and fish: subcommands and flags are always completed, and for `gm new` the completions also offer recipient names and numbers from the address book command configured below. Without a configured command only the subcommands and flags are completed.

Without Home Manager, generate the script with `completions/generate.sh` and install it where your shell looks for completions:

```sh
# bash / fish: source the generated script, e.g. from your rc file
completions/generate.sh $(command -v gm) bash > gm.bash
completions/generate.sh $(command -v gm) fish > gm.fish

# zsh: install as _gm somewhere in your fpath
completions/generate.sh $(command -v gm) zsh > _gm
```

`tests/smoke/completion.sh` drives real bash, zsh and fish with vhs against fictional contacts (opt-in, usage in the file header).

### Address Book

As a convenience for the recipient completion, `gm` can also search your address book. Google Messages has no contact search of its own that `gm` could use, so `gm` asks a command you configure: it must print one `name<TAB>number` per line (a person with several numbers has several lines; further columns are ignored). Set it in `~/.config/google-messages/config.json` (or `$XDG_CONFIG_HOME/google-messages/config.json`), or with the environment variable `GOOGLE_MESSAGES_CONTACTS_COMMAND`, which wins:

```json
{
  "contactsCommand": "khard phone --parsable | awk -F '\\t' -v OFS='\\t' '{print $2, $1}'",
  "defaultCountryCode": "+49"
}
```

Khard is a common source: its `phone --parsable` output is `number<TAB>name<TAB>type`, so the columns have to be swapped as above (`--remove-first-line` is an email-only khard flag). A pipeline only reports the last command's exit status, so wrap the command in a script with `set -o pipefail` if khard failing should not look like an empty address book.

`defaultCountryCode` (also `GOOGLE_MESSAGES_DEFAULT_COUNTRY_CODE`) turns national numbers (`0170…`) into international ones; without it they are skipped, `gm` never guesses a country. Unknown keys in the file are an error.

- `gm contacts [query...]` searches fuzzily (any case, any diacritics, every word must match; digits match the number).
- `gm new <name> "<text>"` resolves only an EXACT, unique name; several numbers or no match fail, and the dry run shows number and name so you can check who gets the message.
- In the TUI, `i` (new chat) accepts a name too: Tab cycles through the matches, Enter takes the picked one. The review always shows the number.

## Fast Repeated Use - `gm serve`

Starting Chromium for every command is slow. `gm serve` starts the headless browser once and keeps it running; every other command and the TUI notice it and attach (they always check for a running browser first, so there is never more than one). Stop it with Ctrl-C or `gm stop`.

- Without `--keep-session` each run parks the tab on `about:blank` when it ends, so the server does not hold the Messages session your Firefox wants (a run then takes roughly 5-15 s).
- With `--keep-session` Messages stays loaded: runs take about a second, but Firefox shows "Use here" for as long as the server runs.
- Only one process talks to the browser at a time: every run takes the lock `<profile>.lock` (others wait up to 30 s, then fail). A dead holder's lock is broken safely. The TUI holds the lock while it is open; if no server is running it starts its own browser and stops it on exit.
- While a server runs, the debugging port is open on the loopback interface — random and free by default (`GOOGLE_MESSAGES_PORT` pins one), but unauthenticated, so any local process can attach to the browser session: stop the server when you are done.

## Using Messages in Other Clients Too

`gm` is its own paired browser (dedicated profile), so Firefox and `gm` can both be signed in. Messages for web only keeps one session active at a time, though: if it is open elsewhere, `gm` stops with `SessionInUse` instead of silently displacing your Firefox tab. Pass `--take-over` to click "Use here" on purpose (Firefox then shows its own "Use here"). Concurrent `gm` runs queue on a lock next to the profile (`<profile>.lock`) and never share or kill each other's browser; a long-running `gm tui` holds that lock until it exits.

## Avoiding Race Conditions

The web client is one shared, stateful page, so `gm` never lets two things act on it at once and never trusts a click it has not verified:

- **One browser, one driver:** commands first look for a running browser and attach to it instead of starting another. Every run holds `<profile>.lock`; others wait up to 30 s, and a dead holder's lock is broken safely. The TUI keeps it while it is open.
- **One session:** Messages for web allows a single active session. `gm` stops with `SessionInUse` rather than racing your other tab, and only `--take-over` clicks "Use here".
- **One operation at a time in the TUI:** while a browser operation runs, keys that would start another answer "Busy"; queued commands run strictly in order. Batch deletes and exports run one after the other and stop at the first failure.
- **Ids, never positions:** targets are matched by exact conversation id (`a[href$=…]`, exact name only for destructive commands), and a single message is deleted only while its fingerprint still matches. Rows are handled as elements, not as indexes, because lazy loading shifts positions.
- **Verify, never assume:** after a delete, exactly the target must have disappeared (otherwise `UnexpectedDeletion`); a send counts only when the number of outgoing messages with exactly that text grows (`SendNotVerified` otherwise, and the view is re-read because the message may have gone out); a new chat is accepted only if the offered recipient has the same digits.
- **Wait for state, not time:** steps wait for the element or condition they need (list rows, dialog button, hidden target) with timeouts. The only fixed pause is the deliberate one before confirming a delete. A dialog that does not appear is retried once, before anything is confirmed; a click on "confirm" is never repeated.
- **No parallel reads for writes:** the TUI marks conversations being deleted (orange) and refuses to open them, so a thread is never read while it disappears; an empty or vanished thread is a normal result, not an error.

## Drift Detection

`gm doctor` checks every selector against the live page and exits non-zero when a required one matches nothing. `gm doctor --record tests/fixtures/live-skeleton.json` stores a structure-only skeleton (tag/class/attribute names, no text) and `--against <file>` diffs the live page with it. `GM_LIVE=1 npm test` runs the live drift test; the fixture app used by the integration tests is kept in line with the real page by `tests/fixture-contract.test.ts`.

## Development

```sh
nix develop -c npm test        # vitest
nix develop -c npm run build
nix build                      # package incl. skill and nixpkgs Playwright browsers
```

Without Nix: `npm install && npx playwright-core install chromium`. After changing `package-lock.json`, update `npmDepsHash` in `flake.nix` with `nix develop -c prefetch-npm-deps package-lock.json`.

## Home Manager

```nix
{
  inputs.google-messages-cli.url = "github:<owner>/google-messages-cli";
  # ...
  imports = [ inputs.google-messages-cli.homeModules.default ];
  programs.google-messages.enable = true;
}
```

Home Manager installs the completions the usual way (the package ships them under `share/`, so `programs.bash`, `programs.zsh` and `programs.fish` pick them up) and can write the configuration:

```nix
programs.google-messages = {
  enable = true;
  contactsCommand = "khard phone --parsable --remove-first-line";
  defaultCountryCode = "+49";
};
```

### Agent Skill

The flake exports the skill as a package, `packages.<system>.skill`: a directory with `SKILL.md` at its root. It is up to you and your agent where to link it, for example for Claude Code:

```nix
home.file.".claude/skills/google-messages".source = inputs.google-messages-cli.packages.${pkgs.stdenv.hostPlatform.system}.skill;
```

(or any other agent's skills directory). The skill expects `gm` on the `PATH`.

## Security

`gm` assumes a single-user machine: the following is about what a local user or process can do, not about remote attackers.

- **Profile:** the profile directory holds an authenticated session for your messages and is gitignored. `--profile` accepts only a dedicated directory: symlinks are refused, and an existing non-empty directory that does not look like a Chromium profile (no `Local State`) is refused; the profile mode is enforced to 0700.
- **Debugging endpoint:** by default Chromium is started with a random free port, discovered from the profile's `DevToolsActivePort` file (`GOOGLE_MESSAGES_PORT` pins a fixed one). The endpoint is loopback-only and unauthenticated: while a browser runs, any local process can attach to the session over CDP. Stop `gm serve` when you are done; `--keep-session` keeps the session reachable for as long as the server runs.
- **Config and `contactsCommand`:** `contactsCommand` is executed via `sh -c` and is trusted configuration, like a shell alias. The config file `~/.config/google-messages/config.json` must be a regular file of at most 64 KiB and must not be group- or world-writable.
- **Message text in argv:** `gm send` and `gm new` pass the message text as a command-line argument, so it is visible in the process list and in shell history — prefer the TUI for sensitive texts on shared machines.
- **Untrusted content:** contact names and parsed message content have control characters (C0/C1 incl. ESC) and Unicode format characters (bidi controls, zero-width) stripped, so terminal escape or bidi spoofing from remote content is defanged; plaintext output (`gm read`, `gm find`) escapes line breaks and tabs so one message stays one output line, while `--json` and exports keep the raw text. `gm inspect` and the probe flows redact UI labels through an action-word allowlist. Confirmations JSON-quote untrusted names.
- **Deletes:** deleting a conversation requires `--yes`; deleting a single message additionally requires the 64-bit (16 hex characters) `--expect` fingerprint of the text you reviewed. Check `gm doctor` and the Trash after changes to the tool.
- **Exports:** exports are plaintext JSON written with mode 0600 and never overwrite an existing file.

Message content is never logged: debug logs contain steps, selectors and timings only.

## License

[MIT](LICENSE) — Copyright (c) 2026 Alexander Lehmann
