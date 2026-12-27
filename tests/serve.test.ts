import { existsSync, statSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  isBrowserRunning,
  processAlive,
  processElapsedSeconds,
  readServer,
  serveBrowser,
  stopServer,
} from "../src/Browser.js"
import { BrowserLaunchError } from "../src/Domain.js"
import { findBrowser } from "../src/Executable.js"

const executablePath = findBrowser(process.env, existsSync)
const PORT = 9_533

let root: string
let profile: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "gm-serve-"))
  profile = join(root, "profile")
})
// Chromium may still be flushing its profile right after it exits: retry instead of flaking.
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))

// No default: `options()` and `options(undefined)` must both mean "automatic port".
const options = (port?: number | undefined) => ({
  profileDir: profile,
  headed: false,
  executablePath: executablePath ?? "chromium",
  port,
  sandbox: process.env["GOOGLE_MESSAGES_NO_SANDBOX"] !== "1",
  takeOver: false,
  pid: process.pid,
  keepSession: false,
})

// Starts a real headless browser on a throw-away profile (no network, never opens Messages).
describe.skipIf(executablePath === undefined)("gm serve", () => {
  it(
    "starts one browser, refuses a second, and cleans up when it ends",
    { timeout: 60_000 },
    async () => {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const { port } = yield* serveBrowser(options(PORT))
            expect(port).toBe(PORT)
            expect(yield* isBrowserRunning(profile, PORT)).toBe(true)
            const info = yield* Effect.promise(() => readServer(profile))
            expect(info).toEqual(expect.objectContaining({ pid: process.pid, keepSession: false }))
            expect(typeof info?.startedAt).toBe("number")
            expect(statSync(`${profile}.server`).mode & 0o777).toBe(0o600)
            // a second server on the same endpoint is refused (the running browser was
            // started with this explicit port; an auto-port browser is found via its
            // DevToolsActivePort file instead)
            const second = yield* Effect.flip(Effect.scoped(serveBrowser(options(PORT))))
            expect(second).toBeInstanceOf(BrowserLaunchError)
            expect(String(second.cause)).toMatch(/already running/)
          }),
        ),
      )
      // leaving the scope stopped the browser and removed the server file
      await expect
        .poll(() => Effect.runPromise(isBrowserRunning(profile, PORT)), { timeout: 10_000 })
        .toBe(false)
      expect(await readServer(profile)).toBeUndefined()
    },
  )

  it("lets Chromium pick a free port when none is configured", { timeout: 60_000 }, async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { port } = yield* serveBrowser(options(undefined))
          expect(typeof port).toBe("number")
          expect(port).toBeGreaterThan(0)
          // the running browser is found again without knowing its port
          expect(yield* isBrowserRunning(profile, undefined)).toBe(true)
        }),
      ),
    )
    await expect
      .poll(() => Effect.runPromise(isBrowserRunning(profile, undefined)), { timeout: 10_000 })
      .toBe(false)
  })

  it("`stop` reports when nothing is running", async () => {
    expect(await Effect.runPromise(stopServer(profile))).toEqual({ _tag: "none" })
  })

  it(
    "`stop` treats a record whose pid was recycled as stale (and never signals it)",
    { timeout: 60_000 },
    async () => {
      // A record far older than this (alive) test process: the pid must have been reused.
      const startedAt = Date.now() - 400 * 24 * 3_600_000
      await writeFile(
        `${profile}.server`,
        JSON.stringify({ pid: process.pid, keepSession: false, startedAt }),
      )
      const result = await Effect.runPromise(stopServer(profile))
      expect(result).toEqual({ _tag: "none" })
      expect(existsSync(`${profile}.server`)).toBe(false)
      // the test process itself was not signalled and is still alive
      expect(processAlive(process.pid)).toBe(true)
      expect(await processElapsedSeconds(process.pid)).toBeGreaterThan(0)
    },
  )
})

describe("processElapsedSeconds", () => {
  it("reports a positive runtime for the running test process", async () => {
    expect(await processElapsedSeconds(process.pid)).toBeGreaterThan(0)
  })

  it("returns undefined for a pid that cannot be inspected", async () => {
    expect(await processElapsedSeconds(999_999_999)).toBeUndefined()
  })
})
