import { spawn, type ChildProcess } from "node:child_process"
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Context, Effect, Layer, Schedule } from "effect"
import { chromium, type Locator, type Page } from "playwright-core"
import {
  BrowserLaunchError,
  NotPaired,
  SelectorNotFound,
  SessionInUse,
  WebClientError,
} from "./Domain.js"
import { withProgress, type ProgressOptions } from "./Progress.js"
import { cleanText } from "./Parse.js"
import { BASE_URL, selectors } from "./Selectors.js"

/**
 * Google refuses sign-in in browsers that are "controlled through software automation", which
 * is what a Playwright-launched browser is (automation switches, debugging pipe, mock keychain).
 * So the browser is always started as a plain process on a dedicated profile with a local
 * debugging port; a human signs in once, and Playwright merely attaches to it over CDP.
 */
export interface BrowserOptions {
  /** Dedicated browser profile holding the signed-in session. */
  readonly profileDir: string
  /** Show the window when this process has to start the browser itself. */
  readonly headed: boolean
  /** Chrome/Chromium executable. Use the same one for `login` and every later run. */
  readonly executablePath: string
  /** Local CDP port (127.0.0.1 only). */
  readonly port: number
  /**
   * Click "Use here" when Messages for web is active elsewhere (e.g. your Firefox tab). Off by
   * default: taking over displaces the other session, so it must be an explicit choice.
   */
  readonly takeOver: boolean
  /** Pid of this process, recorded in the profile lock so stale locks can be detected. */
  readonly pid: number
  /** Chromium sandbox. Keep on: the page renders untrusted content inside your session. */
  readonly sandbox: boolean
  /**
   * Leave the Messages tab loaded when this run ends. Off by default: the tab is parked on
   * about:blank so a browser that outlives the run (`gm serve`) does not keep holding the session
   * your Firefox wants.
   */
  readonly keepSession: boolean
  /**
   * Progress feedback for the start-up and session waits: a spinner on a terminal, plain lines
   * on stderr otherwise. The TUI opts out (it draws its own spinner); `--debug` replaces it
   * with detailed logs.
   */
  readonly progress?: boolean
  /** `--debug`: detailed stderr logs (they would fight with the in-place spinner line). */
  readonly debug?: boolean
}

const endpoint = (port: number): string => `http://127.0.0.1:${port}`

/** Progress wiring for one options object; the TTY state is read here, at the edge. */
const progressOptions = (o: BrowserOptions): ProgressOptions => ({
  sink: (text) => void process.stderr.write(text),
  spinner: o.progress !== false && o.debug !== true && process.stderr.isTTY === true,
})

const browserArgs = (
  o: BrowserOptions,
  headless: boolean,
  startUrl: string,
): ReadonlyArray<string> => [
  `--user-data-dir=${o.profileDir}`,
  `--remote-debugging-port=${o.port}`,
  "--no-first-run",
  "--no-default-browser-check",
  ...(headless ? ["--headless=new"] : []),
  ...(o.sandbox ? [] : ["--no-sandbox"]),
  startUrl,
]

/** Is a browser already listening on our debugging port? */
const isUp = (port: number) =>
  Effect.tryPromise({
    try: async () => {
      const res = await fetch(`${endpoint(port)}/json/version`)
      if (!res.ok) throw new Error(`status ${res.status}`)
    },
    catch: (cause) => new BrowserLaunchError({ cause }),
  })

export const isBrowserRunning = (port: number) =>
  isUp(port).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )

/** Spawn and wait until the process really started; ENOENT becomes a readable error. */
const spawnChecked = (
  o: BrowserOptions,
  headless: boolean,
  detached: boolean,
  startUrl = "about:blank",
) =>
  Effect.tryPromise({
    try: () =>
      new Promise<ChildProcess>((resolve, reject) => {
        const child = spawn(o.executablePath, [...browserArgs(o, headless, startUrl)], {
          stdio: "ignore",
          detached,
        })
        child.once("error", (e) =>
          reject(
            new Error(
              `Could not start "${o.executablePath}" (${e.message}). Install Chrome/Chromium ` +
                "or set GOOGLE_MESSAGES_CHROMIUM to its executable.",
            ),
          ),
        )
        child.once("spawn", () => resolve(child))
      }),
    catch: (cause) => new BrowserLaunchError({ cause }),
  })

/** Start the browser as a child of this process; it is killed when the scope closes. */
const spawnScoped = (o: BrowserOptions) =>
  Effect.acquireRelease(spawnChecked(o, !o.headed, false), (child) =>
    Effect.sync(() => void child.kill()),
  )

/** Start a visible browser that outlives this process, for signing in by hand. */
export const startLoginBrowser = (o: BrowserOptions) =>
  spawnChecked(o, false, true, BASE_URL).pipe(Effect.map((child) => child.unref()))

/** Resolves true as soon as any locator has a visible match; false when none shows in time. */
const anyVisible = (locators: ReadonlyArray<Locator>, timeout: number): Promise<boolean> =>
  new Promise((resolve) => {
    let pending = locators.length
    locators.forEach((l) =>
      l
        .first()
        .waitFor({ state: "visible", timeout })
        .then(
          () => resolve(true),
          () => {
            pending -= 1
            if (pending === 0) resolve(false)
          },
        ),
    )
  })

/**
 * When Messages for web is active in another tab/browser it asks "Use here?". Without `takeOver`
 * that is an error (we never silently displace your other session); with it we click through.
 */
export const handleUseHere = (page: Page, takeOver: boolean) =>
  Effect.gen(function* () {
    const button = page.locator(selectors.useHereButton).first()
    // Settle as soon as EITHER the dialog or real content shows. The list CONTAINER is not
    // enough: it renders (with a spinner) before Google decides whether this session is the
    // active one, and the "Use here" dialog only appears after that. Conversation rows exist only
    // once the session is active here, so they are the reliable signal.
    // (`locator.or(...).first()` would wait on whichever match comes first in the DOM, even a
    // hidden one, so the two waits are raced explicitly.)
    const rows = page.locator(selectors.conversationItem)
    const shown = yield* Effect.promise(async () => {
      const settled = await anyVisible([rows, button], 20_000)
      return settled && (await button.isVisible())
    })
    if (!shown) return
    if (!takeOver) {
      return yield* new SessionInUse({
        message:
          "Messages for web is active in another tab or browser (e.g. Firefox). Close it, or " +
          "pass --take-over to use this session here (the other one will show 'Use here').",
      })
    }
    yield* Effect.promise(() => button.click())
  })

export const processAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const exists = (e: unknown, code: string): boolean =>
  e instanceof Error && "code" in e && e.code === code

/**
 * Remove `dir` if its owner is dead. Breaking is itself serialised by a short-lived guard
 * directory and the owner is re-read INSIDE the guard: two waiters can therefore never both
 * break the same stale lock, and nobody can delete a fresh lock another waiter just took.
 */
const breakIfStale = async (dir: string): Promise<void> => {
  const guard = `${dir}.break`
  try {
    await mkdir(guard)
  } catch (e) {
    if (!exists(e, "EEXIST")) throw e
    // a breaker that crashed mid-way must not block everyone forever
    const age = Date.now() - ((await stat(guard).catch(() => undefined))?.mtimeMs ?? Date.now())
    if (age > 10_000) await rm(guard, { recursive: true, force: true })
    return
  }
  try {
    const owner = Number(await readFile(join(dir, "pid"), "utf8").catch(() => "0"))
    const age = Date.now() - ((await stat(dir).catch(() => undefined))?.mtimeMs ?? Date.now())
    // owner 0: the lock was just created (pid not written yet) or its holder died before writing
    if (owner > 0 ? !processAlive(owner) : age > 10_000)
      await rm(dir, { recursive: true, force: true })
  } finally {
    await rm(guard, { recursive: true, force: true })
  }
}

/**
 * The one lock every browser user takes: concurrent `gm` runs queue here, so at most one process
 * talks to the browser at a time (and only one browser is ever started). `mkdir` is atomic;
 * stale locks (dead pid) are broken safely, see `breakIfStale`. Waiting is bounded (~30 s).
 */
export const profileLock = (profileDir: string, pid: number, attempts = 60) =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: async () => {
        const dir = `${profileDir}.lock`
        for (let attempt = 0; attempt < attempts; attempt++) {
          try {
            await mkdir(dir)
            await writeFile(join(dir, "pid"), String(pid))
            return dir
          } catch (e) {
            if (!exists(e, "EEXIST")) throw e
            await breakIfStale(dir)
            await sleep(attempt === 0 ? 50 : 500)
          }
        }
        throw new Error("Timed out waiting for another gm process to finish")
      },
      catch: (cause) => new BrowserLaunchError({ cause }),
    }),
    (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
  )

/** What `gm serve` leaves next to the profile so other runs know a server is up. */
export interface ServerInfo {
  readonly pid: number
  readonly keepSession: boolean
}

const serverFile = (profileDir: string): string => `${profileDir}.server`

/** Pure: parse the server file; anything malformed counts as "no server". */
export const parseServerInfo = (text: string): ServerInfo | undefined => {
  try {
    const v: unknown = JSON.parse(text)
    return typeof v === "object" &&
      v !== null &&
      "pid" in v &&
      typeof v.pid === "number" &&
      Number.isInteger(v.pid) &&
      v.pid > 0 &&
      "keepSession" in v &&
      typeof v.keepSession === "boolean"
      ? { pid: v.pid, keepSession: v.keepSession }
      : undefined
  } catch {
    return undefined
  }
}

/** The running `gm serve`, if any (a stale file of a dead process is ignored). */
export const readServer = async (profileDir: string): Promise<ServerInfo | undefined> => {
  const info = parseServerInfo(await readFile(serverFile(profileDir), "utf8").catch(() => ""))
  return info !== undefined && processAlive(info.pid) ? info : undefined
}

/**
 * `gm serve`: start the headless browser ONCE and keep it running until interrupted, so later
 * `gm` commands (and the TUI) attach to it instead of paying the start-up cost. Refuses to start
 * when a browser already listens on the port, so there is never more than one. The lock is held
 * only while starting: afterwards every client takes it per run, one at a time.
 */
export const serveBrowser = (o: BrowserOptions) =>
  Effect.gen(function* () {
    const child = yield* Effect.scoped(
      Effect.gen(function* () {
        yield* profileLock(o.profileDir, o.pid)
        if (yield* isBrowserRunning(o.port)) {
          return yield* new BrowserLaunchError({
            cause: `a browser is already running on port ${o.port} (stop it with "gm stop")`,
          })
        }
        const c = yield* spawnChecked(o, !o.headed, false)
        yield* isUp(o.port).pipe(
          Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 60 }),
        )
        yield* Effect.promise(() =>
          writeFile(
            serverFile(o.profileDir),
            JSON.stringify({ pid: o.pid, keepSession: o.keepSession }),
          ),
        )
        return c
      }),
    )
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        child.kill()
        await rm(serverFile(o.profileDir), { force: true })
      }),
    )
    return child
  })

/** `gm stop`: ask the running server to shut down; true when one was running. */
export const stopServer = (profileDir: string) =>
  Effect.promise(async () => {
    const info = await readServer(profileDir)
    if (info === undefined) {
      await rm(serverFile(profileDir), { force: true })
      return false
    }
    process.kill(info.pid, "SIGTERM")
    for (let i = 0; i < 40 && processAlive(info.pid); i++) await sleep(250)
    return true
  })

/** Owns the Playwright page for the lifetime of the layer. */
export class Browser extends Context.Service<Browser, { readonly page: Page }>()(
  "google-messages/Browser",
) {
  /** Attach to (or start) the browser and open the web client without checking the session. */
  static readonly layerUnchecked = (o: BrowserOptions) =>
    Layer.effect(
      Browser,
      Effect.gen(function* () {
        yield* Effect.logDebug("waiting for profile lock")
        yield* profileLock(o.profileDir, o.pid)
        const server = yield* Effect.promise(() => readServer(o.profileDir))
        const alreadyRunning = yield* isBrowserRunning(o.port)
        const progress = progressOptions(o)
        const page = yield* withProgress(
          alreadyRunning
            ? "Connecting to the running browser…"
            : "Starting Chromium and opening messages.google.com…",
          Effect.gen(function* () {
            if (!alreadyRunning) {
              yield* Effect.logDebug("starting browser", { headed: o.headed, port: o.port })
              yield* spawnScoped(o)
              yield* isUp(o.port).pipe(
                Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 60 }),
              )
            }
            yield* Effect.logDebug("attaching over CDP")
            // Disconnecting never closes a browser we did not start; ours is killed by the scope.
            const browser = yield* Effect.acquireRelease(
              Effect.tryPromise({
                try: () => chromium.connectOverCDP(endpoint(o.port)),
                catch: (cause) => new BrowserLaunchError({ cause }),
              }),
              (b) => Effect.promise(() => b.close()),
            )
            return yield* Effect.tryPromise({
              try: async () => {
                const context = browser.contexts()[0]
                if (context === undefined) throw new Error("browser exposed no context")
                const p =
                  context.pages().find((x) => x.url().startsWith("https://messages.google.com")) ??
                  context.pages().find((x) => x.url() === "about:blank") ??
                  (await context.newPage())
                if (!p.url().startsWith(BASE_URL))
                  await p.goto(BASE_URL, { waitUntil: "domcontentloaded" })
                return p
              },
              catch: (cause) => new BrowserLaunchError({ cause }),
            })
          }),
          progress,
        )
        // A browser that outlives this run must not keep the Messages session: park the tab.
        // (A browser we started ourselves is killed anyway.)
        if (alreadyRunning && !o.keepSession && server?.keepSession !== true) {
          yield* Effect.addFinalizer(() =>
            Effect.promise(() =>
              page.goto("about:blank").then(
                () => undefined,
                () => undefined,
              ),
            ),
          )
        }
        yield* Effect.logDebug("page ready, checking for 'Use here' dialog")
        yield* withProgress(
          "Waiting for the Messages session (if it is active in another tab or browser, " +
            "close it there or pass --take-over)…",
          handleUseHere(page, o.takeOver),
          progress,
        )
        yield* Effect.logDebug("session active in this browser")
        return Browser.of({ page })
      }),
    )

  /** Attach and require a signed-in session; fails with `NotPaired` otherwise. */
  static readonly layer = (o: BrowserOptions) =>
    Layer.effect(
      Browser,
      Effect.gen(function* () {
        const browser = yield* Browser
        yield* withProgress(
          "Waiting for the conversation list (up to 20 s)…",
          waitForPaired(browser.page, 20_000),
          progressOptions(o),
        )
        return browser
      }),
    ).pipe(Layer.provide(Browser.layerUnchecked(o)))
}

/**
 * URL markers of the unpaired state: Google sign-in, the welcome page the live site shows
 * when the session is absent or expired (`/web/welcome?redirectUrl=…`, verified 2026-12),
 * and the legacy authentication page.
 */
const SIGNED_OUT_MARKERS = ["accounts.google.com", "/web/welcome", "/web/authentication"] as const

/** Pure: does a page URL say "not signed in"? */
export const signedOutUrl = (url: string): boolean =>
  SIGNED_OUT_MARKERS.some((marker) => url.includes(marker))

/**
 * Wait for the conversation list. When it never appears, tell "not signed in" (sign-in page,
 * welcome page or QR code visible) apart from Google's own error banner, and keep the page
 * URL in a genuine selector miss so a stale selector stays diagnosable.
 */
export const waitForPaired = (page: Page, timeoutMs: number) =>
  Effect.tryPromise({
    try: () => page.locator(selectors.conversationList).first().waitFor({ timeout: timeoutMs }),
    catch: () => undefined,
  }).pipe(
    Effect.catch(() =>
      Effect.gen(function* () {
        const url = page.url()
        const qrVisible = yield* Effect.tryPromise({
          try: () => page.locator(selectors.qrCode).first().isVisible(),
          catch: () => false,
        }).pipe(Effect.orElseSucceed(() => false))
        if (signedOutUrl(url) || qrVisible) {
          return yield* new NotPaired({
            message:
              "Not signed in. Run `gm login`, sign in to Google, confirm the pairing on your phone, then quit that browser.",
          })
        }
        const banner = yield* Effect.promise(() =>
          page
            .locator(selectors.errorBanner)
            .first()
            .innerText({ timeout: 1_000 })
            .then(cleanText, () => ""),
        )
        if (banner !== "") {
          return yield* new WebClientError({ banner })
        }
        return yield* new SelectorNotFound({
          step: `wait for conversation list (page ${url})`,
          selector: selectors.conversationList,
        })
      }),
    ),
  )
