# AGENTS.md

- Stack: TypeScript (ESM, strict) + Effect v4 (`effect`, `effect/cli`, `@effect/platform-node`) + Playwright + Ink. Functional style: pure reducers/parsers, errors as tagged values in the Effect `E` channel, ambient state (env, home dir) read only in `src/main.ts`.
- Run everything through `nix develop -c ...` (`npm test`, `npm run build`, `npm run typecheck`, `npm run format:check`).
- All DOM selectors live in `src/Selectors.ts`; they were checked against the live site in 2026-12 (`gm doctor`, `gm inspect --delete-flow|--message-flow`). When Google changes the UI, re-probe with those commands and keep `tests/fixtures/messages-app.ts` in line (`tests/fixture-contract.test.ts` flags mismatches). New files must be `git add`-ed before `nix build` sees them. Logs (`--debug`) and probes must never contain message text or contact names.
- Hooks: git-hooks.nix (nixfmt, ripsecrets, convco, prettier) — no other hook manager. Decision recorded here.
- `nix flake check --no-build` is the default verification; ask before the full `nix flake check`.
- After changing `package-lock.json`, recompute `npmDepsHash` in `flake.nix`.
- TUI smoke test: `tests/smoke/tui.tape` + `tests/smoke/tui.sh` (vhs, opt-in, real paired account, `GM_BIN=result/bin/gm tests/smoke/tui.sh`; run `nix build` first, `result/` goes stale). Whenever TUI keys, prompts, status texts or the help screen change (`src/tui/state.ts`, `src/tui/run.tsx`), update the tape and the keyword checks in `tui.sh` in the same commit, and run it. It must never press `y` (nothing may be sent), use only fictional numbers, and check keywords only: the recording holds the user's chat list, so never read or keep it.
- No secrets, PII (real names, numbers, local home paths such as `/Users/<name>`) or company names (except Google) in the tree, commit messages or history. Use fictional values (`+493023125000` is a reserved fictional number, `+491701234567` a placeholder) and `/path/to/...`. Before publishing, scan tree and history (`git grep`, `git log --all -p -S...`).
- Never commit browser profiles or message content; never run `delete` against a real account without user confirmation.
