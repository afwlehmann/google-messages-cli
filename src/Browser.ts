import { spawn, type ChildProcess } from "node:child_process"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Context, Effect, Layer, Schedule } from "effect"
import { chromium, type Locator, type Page } from "playwright-core"
import { BrowserLaunchError, NotPaired, SelectorNotFound, SessionInUse } from "./Domain.js"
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
}

const endpoint = (port: number): string => `http://127.0.0.1:${port}`

const browserArgs = (o: BrowserOptions, headless: boolean): ReadonlyArray<string> => [
  `--user-data-dir=${o.profileDir}`,
  `--remote-debugging-port=${o.port}`,
  "--no-first-run",
  "--no-default-browser-check",
  ...(headless ? ["--headless=new"] : []),
  ...(o.sandbox ? [] : ["--no-sandbox"]),
  BASE_URL,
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
const spawnChecked = (o: BrowserOptions, headless: boolean, detached: boolean) =>
  Effect.tryPromise({
    try: () =>
      new Promise<ChildProcess>((resolve, reject) => {
        const child = spawn(o.executablePath, [...browserArgs(o, headless)], {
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
  spawnChecked(o, false, true).pipe(Effect.map((child) => child.unref()))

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

const processAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * One browser owns the profile, so concurrent `gm` runs queue on a lock directory next to it
 * instead of attaching to each other's browser and killing it on exit. Stale locks (dead pid)
 * are broken automatically. Waiting is bounded (~30 s): fail fast rather than hang.
 */
const profileLock = (o: BrowserOptions) =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: async () => {
        const dir = `${o.profileDir}.lock`
        for (let attempt = 0; attempt < 60; attempt++) {
          try {
            await mkdir(dir)
            await writeFile(join(dir, "pid"), String(o.pid))
            return dir
          } catch (e) {
            if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e
            const owner = Number(await readFile(join(dir, "pid"), "utf8").catch(() => "0"))
            if (owner > 0 && !processAlive(owner)) await rm(dir, { recursive: true, force: true })
            else await new Promise((r) => setTimeout(r, 500))
          }
        }
        throw new Error("Timed out waiting for another gm process to finish")
      },
      catch: (cause) => new BrowserLaunchError({ cause }),
    }),
    (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
  )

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
        yield* profileLock(o)
        if (!(yield* isBrowserRunning(o.port))) {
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
        const page = yield* Effect.tryPromise({
          try: async () => {
            const context = browser.contexts()[0]
            if (context === undefined) throw new Error("browser exposed no context")
            const p =
              context.pages().find((x) => x.url().startsWith("https://messages.google.com")) ??
              (await context.newPage())
            if (!p.url().startsWith(BASE_URL))
              await p.goto(BASE_URL, { waitUntil: "domcontentloaded" })
            return p
          },
          catch: (cause) => new BrowserLaunchError({ cause }),
        })
        yield* Effect.logDebug("page ready, checking for 'Use here' dialog")
        yield* handleUseHere(page, o.takeOver)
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
        yield* waitForPaired(browser.page, 20_000)
        return browser
      }),
    ).pipe(Layer.provide(Browser.layerUnchecked(o)))
}

/**
 * Wait for the conversation list. When it never appears, tell "not signed in" (Google sign-in
 * page or QR code visible) apart from "selectors are stale".
 */
export const waitForPaired = (page: Page, timeoutMs: number) =>
  Effect.tryPromise({
    try: () => page.locator(selectors.conversationList).first().waitFor({ timeout: timeoutMs }),
    catch: () => undefined,
  }).pipe(
    Effect.catch(() =>
      Effect.tryPromise({
        try: async () =>
          page.url().includes("accounts.google.com") ||
          (await page.locator(selectors.qrCode).first().isVisible()),
        catch: () => false,
      }).pipe(
        Effect.orElseSucceed(() => false),
        Effect.flatMap((signedOut): Effect.Effect<never, NotPaired | SelectorNotFound> =>
          signedOut
            ? Effect.fail(
                new NotPaired({
                  message:
                    "Not signed in. Run `gm login`, sign in to Google, confirm the pairing on your phone, then quit that browser.",
                }),
              )
            : Effect.fail(
                new SelectorNotFound({
                  step: "wait for conversation list",
                  selector: selectors.conversationList,
                }),
              ),
        ),
      ),
    ),
  )
