# AGENTS.md

- Stack: TypeScript (ESM, strict) + Effect v4 (`effect`, `effect/cli`, `@effect/platform-node`) + Playwright + Ink. Functional style: pure reducers/parsers, errors as tagged values in the Effect `E` channel, ambient state (env, home dir) read only in `src/main.ts`.
- Run everything through `nix develop -c ...` (`npm test`, `npm run build`, `npm run typecheck`, `npm run format:check`).
- All DOM selectors live in `src/Selectors.ts`; they are unverified against the live site (see README).
- Hooks: git-hooks.nix (nixfmt, ripsecrets, convco, prettier) — no other hook manager. Decision recorded here.
- `nix flake check --no-build` is the default verification; ask before the full `nix flake check`.
- After changing `package-lock.json`, recompute `npmDepsHash` in `flake.nix`.
- Never commit browser profiles or message content; never run `delete` against a real account without user confirmation.
