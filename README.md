# google-messages-cli (`gm`)

CLI, vim-style TUI and agent skill for [Google Messages for web](https://messages.google.com/web).
Google Messages is end-to-end encrypted and has no API, so this drives the web client with
Playwright (headless Chromium) using a persistent, once-paired browser profile.

> **Status:** the DOM selectors in `src/Selectors.ts` are best-effort guesses and are **not yet
> verified against the live site**. Run `login`, inspect the DOM and adjust them before relying on
> `list`/`read`/`find`/`delete`.

## Usage

```sh
gm login                       # visible browser: scan the QR code on your phone
gm list [--limit 30] [--unread]
gm read <id-or-name> [--limit 50]
gm find "<query>" [--in <conversation>]
gm delete <conversation> --dry-run
gm delete <conversation> --message <index> --dry-run   # prints a fingerprint
gm delete <conversation> --message <index> --yes --expect <fingerprint>
gm tui
```

Global flags: `--json`, `--headed`, `--profile <dir>` (default `~/.local/share/google-messages/profile`).
Env: `GOOGLE_MESSAGES_CHROMIUM` selects a Chromium executable; `GOOGLE_MESSAGES_NO_SANDBOX=1` disables the Chromium sandbox (off by default; only for containers that cannot run it).

### TUI keys

`j/k` move · `gg/G` top/bottom · `Ctrl-d/u` half page · `l`/`Enter` open · `h`/`Esc` back ·
`Tab` switch pane · `/` search (`n/N` next/prev) · `dd` delete (confirm `y`) · `r` refresh ·
`:q` `:find x` `:delete` `:refresh` · `?` help · `q` quit.

## Development

```sh
nix develop -c npm test        # vitest
nix develop -c npm run build
nix build                      # package incl. skill and nixpkgs Playwright browsers
```

Without Nix: `npm install && npx playwright-core install chromium`.
After changing `package-lock.json`, update `npmDepsHash` in `flake.nix` with
`nix develop -c prefetch-npm-deps package-lock.json`.

## Home Manager

```nix
{
  inputs.google-messages-cli.url = "path:/path/to/google-messages-cli";
  # ...
  imports = [ inputs.google-messages-cli.homeModules.default ];
  programs.google-messages = {
    enable = true;
    skill.enable = true; # symlinks the skill into ~/.claude/skills/google-messages
  };
}
```

## Security

The profile directory holds an authenticated session for your messages: it is created with mode
0700, gitignored, and message content is never logged. Deletion is irreversible and requires `--yes`.
