/**
 * LIVE drift detector: runs against the real Google Messages with your signed-in profile.
 * Skipped unless GM_LIVE=1, because it needs a paired profile and touches the real site
 * (read-only: it lists conversations and opens one; it never deletes anything).
 *
 *   GM_LIVE=1 GM_LIVE_TAKE_OVER=1 npm test                   # compare the live site with the recorded structure
 *   gm doctor --record tests/fixtures/live-skeleton.json   # (re)record after an intended UI update
 *
 * It fails when (a) a selector in src/Selectors.ts no longer matches the live page, or (b) the DOM
 * structure of a conversation row / message row differs from tests/fixtures/live-skeleton.json.
 * Either means Google changed the UI: update src/Selectors.ts, the fixture app used by the
 * integration tests, and re-record the skeleton.
 */
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Browser } from "../../src/Browser.js"
import { formatDoctor, missingRequired, runDoctor } from "../../src/Doctor.js"
import { parseEnv } from "../../src/Env.js"
import { diffSkeletons, type Skeletons } from "../../src/Skeleton.js"

const live = process.env["GM_LIVE"] === "1"
const recordedPath = new URL("../fixtures/live-skeleton.json", import.meta.url)

describe.skipIf(!live)("live Google Messages", () => {
  it(
    "still matches the selectors and the recorded DOM structure",
    { timeout: 120_000 },
    async () => {
      const parsed = parseEnv(process.env, homedir(), existsSync)
      if (parsed._tag === "Invalid") throw new Error(parsed.problems.join("; "))
      const { env } = parsed
      const report = await Effect.runPromise(
        runDoctor().pipe(
          Effect.provide(
            Browser.layer({
              profileDir: process.env["GM_PROFILE"] ?? env.defaultProfile,
              headed: false,
              executablePath: env.executablePath ?? "chromium",
              port: env.port,
              sandbox: env.sandbox,
              // opt-in: the live run displaces an open Firefox session (GM_LIVE_TAKE_OVER=1)
              takeOver: process.env["GM_LIVE_TAKE_OVER"] === "1",
              pid: process.pid,
              keepSession: false,
            }),
          ),
        ),
      )

      const missing = missingRequired(report.checks)
      expect(missing, formatDoctor(report.checks, [])).toEqual([])

      expect(
        existsSync(recordedPath),
        "no recorded skeleton: run `gm doctor --record tests/fixtures/live-skeleton.json`",
      ).toBe(true)
      const recorded = JSON.parse(readFileSync(recordedPath, "utf8")) as Skeletons
      const drift = diffSkeletons(recorded, report.skeletons)
      expect(drift, `DOM structure drifted:\n${drift.join("\n")}`).toEqual([])
    },
  )
})
