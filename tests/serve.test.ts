import { existsSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { isBrowserRunning, readServer, serveBrowser, stopServer } from "../src/Browser.js"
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

const options = () => ({
  profileDir: profile,
  headed: false,
  executablePath: executablePath ?? "chromium",
  port: PORT,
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
            yield* serveBrowser(options())
            expect(yield* isBrowserRunning(PORT)).toBe(true)
            expect(yield* Effect.promise(() => readServer(profile))).toEqual({
              pid: process.pid,
              keepSession: false,
            })
            // a second server (or any second browser) on the same port is refused
            const second = yield* Effect.flip(Effect.scoped(serveBrowser(options())))
            expect(second).toBeInstanceOf(BrowserLaunchError)
            expect(String(second.cause)).toMatch(/already running/)
          }),
        ),
      )
      // leaving the scope stopped the browser and removed the server file
      await expect
        .poll(() => Effect.runPromise(isBrowserRunning(PORT)), { timeout: 10_000 })
        .toBe(false)
      expect(await readServer(profile)).toBeUndefined()
    },
  )

  it("`stop` reports when nothing is running", async () => {
    expect(await Effect.runPromise(stopServer(profile))).toBe(false)
  })
})
