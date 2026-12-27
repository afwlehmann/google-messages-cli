import { execFile, spawn, type ChildProcess } from "node:child_process"
import { chmodSync, lstatSync, mkdirSync, readdirSync } from "node:fs"
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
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
  /** Local CDP port (127.0.0.1 only); `undefined` means the browser picks a free one. */
  readonly port: number | undefined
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

/**
 * Chromium writes the debugging port it actually listens on as the first line of this file
 * (`--remote-debugging-port=0` makes it pick a free port instead of a fixed, predictable one
 * that any local process could squat on).
 */
export const devtoolsPortPath = (profileDir: string): string =>
  join(profileDir, "DevToolsActivePort")

/** Pure: the port from the first line of a DevToolsActivePort file, or undefined. */
export const parseDevtoolsPort = (text: string): number | undefined => {
  const first = (text.split("\n")[0] ?? "").trim()
  const port = Number(first)
  return /^\d+$/.test(first) && Number.isInteger(port) && port >= 1 && port <= 65_535
    ? port
    : undefined
}

/**
 * Pure: does a `/json/version` body identify a Chromium-family debugging endpoint listening on
 * exactly this port? Checking the ws host (not just "some ws URL") stops a squatter process on
 * the port from passing itself off as our browser.
 */
export const validVersionResponse = (body: unknown, port: number): boolean => {
  if (typeof body !== "object" || body === null) return false
  const b = body as Record<string, unknown>
  return (
    typeof b["Browser"] === "string" &&
    /chrome|chromium|edg|brave/i.test(b["Browser"]) &&
    typeof b["webSocketDebuggerUrl"] === "string" &&
    b["webSocketDebuggerUrl"].startsWith(`ws://127.0.0.1:${port}/`)
  )
}

/**
 * Ask the port for its identity and only accept a genuine Chromium debugging endpoint bound to
 * 127.0.0.1 on exactly this port. Any other answer (dead port, squatter service, wrong host)
 * is a launch error.
 */
const probeEndpoint = (port: number) =>
  Effect.tryPromise({
    try: async () => {
      const res = await fetch(`${endpoint(port)}/json/version`, {
        signal: AbortSignal.timeout(3_000),
      })
      if (!res.ok) throw new Error(`HTTP status ${res.status}`)
      const body: unknown = await res.json()
      if (!validVersionResponse(body, port)) throw new Error("not a Chromium debugging endpoint")
    },
    catch: (cause) =>
      new BrowserLaunchError({
        cause: `port ${port} did not answer as a Chromium debugging endpoint on 127.0.0.1: ${String(cause)}`,
      }),
  })

/**
 * Wait until Chromium has written its auto-picked debugging port into the profile, then return
 * it. The file appears (with the port as its first line) once the DevTools server is up.
 */
const waitForDevtoolsPort = (profileDir: string, timeoutMs = 15_000) =>
  Effect.gen(function* () {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const text: string | undefined = yield* Effect.promise(() =>
        readFile(devtoolsPortPath(profileDir), "utf8").catch(() => undefined),
      )
      const port = text === undefined ? undefined : parseDevtoolsPort(text)
      if (port !== undefined) return port
      yield* Effect.sleep("250 millis")
    }
    return yield* new BrowserLaunchError({
      cause: `the browser did not write a debugging port to ${devtoolsPortPath(profileDir)} within ${timeoutMs / 1000} s`,
    })
  })

/**
 * Is a browser already listening on our debugging endpoint? The port is either explicit or
 * read from the profile's DevToolsActivePort file (auto-picked port of a running browser);
 * without a port there is nothing to ask, and any probe failure (squatter, dead browser)
 * counts as "not running" — never as "ours".
 */
export const isBrowserRunning = (profileDir: string, port: number | undefined) =>
  Effect.gen(function* () {
    const resolved =
      port ??
      (yield* Effect.promise(() =>
        readFile(devtoolsPortPath(profileDir), "utf8")
          .then(parseDevtoolsPort)
          .catch(() => undefined),
      ))
    if (resolved === undefined) return false
    return yield* probeEndpoint(resolved).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    )
  })

/** Progress wiring for one options object; the TTY state is read here, at the edge. */
const progressOptions = (o: BrowserOptions): ProgressOptions => ({
  sink: (text) => void process.stderr.write(text),
  spinner: o.progress !== false && o.debug !== true && process.stderr.isTTY === true,
  width: process.stderr.columns,
})

const browserArgs = (
  o: BrowserOptions,
  headless: boolean,
  startUrl: string,
): ReadonlyArray<string> => [
  `--user-data-dir=${o.profileDir}`,
  // Port 0 lets Chromium pick a free port itself and record it in DevToolsActivePort; an
  // explicit port is used verbatim (and validated against squatters before attaching).
  `--remote-debugging-port=${o.port ?? 0}`,
  "--no-first-run",
  "--no-default-browser-check",
  ...(headless ? ["--headless=new"] : []),
  ...(o.sandbox ? [] : ["--no-sandbox"]),
  startUrl,
]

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

/**
 * Validate and prepare the profile directory BEFORE anything touches it. Deliberately strict:
 * a symlink is never followed (its target would be chmodded through), an unrelated directory
 * is never adopted or chmodded, and only a directory that looks like a browser profile (empty,
 * or containing Chromium's own "Local State" marker) is accepted. Sync on purpose: it runs at
 * option-building time, before any Effect, and throws plain Errors the caller wraps.
 */
export const prepareProfileDir = (profile: string): void => {
  const st = lstatSync(profile, { throwIfNoEntry: false })
  if (st?.isSymbolicLink()) throw new Error(`--profile ${profile} must not be a symlink`)
  if (st !== undefined && !st.isDirectory())
    throw new Error(`--profile ${profile} exists but is not a directory`)
  if (st === undefined) {
    // Fresh profile: create it private from the start (mode applies to every created level).
    mkdirSync(profile, { recursive: true, mode: 0o700 })
  } else {
    const entries = readdirSync(profile)
    if (entries.length > 0 && !entries.includes("Local State"))
      throw new Error(
        `--profile ${profile} is not empty and does not look like a browser profile: ` +
          "use a dedicated directory (an empty one or an existing Chromium profile)",
      )
  }
  // mkdir's mode only applies to directories it creates: enforce 0700 on the existing ones too.
  chmodSync(profile, 0o700)
}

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

/** Pure: `ps -o etime=` output (`SS`, `MM:SS`, `HH:MM:SS`, `DD-HH:MM:SS`) into seconds. */
export const parseEtime = (text: string): number | undefined => {
  const line = text.trim()
  if (!line.includes("-")) {
    const parts = line.split(":")
    if (parts.length === 0 || parts.length > 3 || !parts.every((p) => /^\d+$/.test(p)))
      return undefined
    const [sec = "0", min = "0", hour = "0"] = [...parts].reverse()
    return Number(hour) * 3_600 + Number(min) * 60 + Number(sec)
  }
  const [dayText, time] = line.split("-")
  if (time === undefined || !/^\d+$/.test(dayText ?? "")) return undefined
  const parts = time.split(":")
  if (parts.length !== 3 || !parts.every((p) => /^\d+$/.test(p))) return undefined
  const [hour, min, sec] = parts
  return Number(dayText) * 86_400 + Number(hour) * 3_600 + Number(min) * 60 + Number(sec)
}

const execFileP = promisify(execFile)

/**
 * How long the process behind a pid has existed (best-effort identity check against PID
 * reuse): a record claiming the pid is much older than the process actually is means the OS
 * recycled the pid and the record must not be trusted for killing. `ps` is POSIX and present
 * on macOS/Linux; any failure (ps missing, process gone, odd output) means "unknown".
 */
export const processElapsedSeconds = async (pid: number): Promise<number | undefined> => {
  try {
    const { stdout } = await execFileP("ps", ["-p", String(pid), "-o", "etime="])
    return parseEtime(stdout)
  } catch {
    return undefined
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const exists = (e: unknown, code: string): boolean =>
  e instanceof Error && "code" in e && e.code === code

/**
 * Pure: the pid file's owner (`"<pid>"` written by older gm versions, `"<pid> <startedAtMs>"`
 * by current ones). Garbage (empty file, non-numeric tokens, extra tokens) counts as no owner.
 */
export const parseLockOwner = (
  text: string,
): { pid: number; startedAt: number | undefined } | undefined => {
  const tokens = text.trim().split(/\s+/)
  if (tokens.length > 2 || !/^\d+$/.test(tokens[0] ?? "")) return undefined
  const pid = Number(tokens[0])
  if (pid <= 0) return undefined
  if (tokens.length === 1) return { pid, startedAt: undefined }
  const startedAt = Number(tokens[1])
  return /^\d+$/.test(tokens[1] ?? "") && Number.isFinite(startedAt)
    ? { pid, startedAt }
    : undefined
}

/**
 * Remove `dir` if its owner is dead (or demonstrably a recycled pid). Breaking is itself
 * serialised by a short-lived guard directory and the owner is re-read INSIDE the guard: two
 * waiters can therefore never both break the same stale lock, and nobody can delete a fresh
 * lock another waiter just took.
 */
const breakIfStale = async (dir: string): Promise<void> => {
  const guard = `${dir}.break`
  try {
    await mkdir(guard, { mode: 0o700 })
  } catch (e) {
    if (!exists(e, "EEXIST")) throw e
    // a breaker that crashed mid-way must not block everyone forever
    const age = Date.now() - ((await stat(guard).catch(() => undefined))?.mtimeMs ?? Date.now())
    if (age > 10_000) await rm(guard, { recursive: true, force: true })
    return
  }
  try {
    const owner = parseLockOwner(await readFile(join(dir, "pid"), "utf8").catch(() => ""))
    const age = Date.now() - ((await stat(dir).catch(() => undefined))?.mtimeMs ?? Date.now())
    const stale = await (async (): Promise<boolean> => {
      // no owner: the lock was just created (pid not written yet) or its holder died first
      if (owner === undefined) return age > 10_000
      if (!processAlive(owner.pid)) return true
      if (owner.startedAt === undefined) return false
      // owner alive and the pid file records when it took the lock: a live process that is
      // much YOUNGER than the lock means the OS recycled the pid — the lock is stale anyway.
      const lockAgeSec = (Date.now() - owner.startedAt) / 1000
      const elapsed = await processElapsedSeconds(owner.pid)
      // elapsed unknown (ps missing etc.): stay conservative, the owner looks alive
      return elapsed !== undefined && elapsed < lockAgeSec - 5
    })()
    if (stale) await rm(dir, { recursive: true, force: true })
  } finally {
    await rm(guard, { recursive: true, force: true })
  }
}

/**
 * The one lock every browser user takes: concurrent `gm` runs queue here, so at most one process
 * talks to the browser at a time (and only one browser is ever started). `mkdir` is atomic;
 * stale locks (dead or recycled pid) are broken safely, see `breakIfStale`. Waiting is bounded
 * (~30 s). The lock dir and pid file are private (0700/0600): they name processes and times.
 */
export const profileLock = (profileDir: string, pid: number, attempts = 60) =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: async () => {
        const dir = `${profileDir}.lock`
        for (let attempt = 0; attempt < attempts; attempt++) {
          try {
            await mkdir(dir, { mode: 0o700 })
            await writeFile(join(dir, "pid"), `${pid} ${Date.now()}`, { mode: 0o600 })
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
  /** When the record was written (ms epoch); undefined in files from older gm versions. */
  readonly startedAt: number | undefined
}

const serverFile = (profileDir: string): string => `${profileDir}.server`

/** Pure: parse the server file; anything malformed counts as "no server". */
export const parseServerInfo = (text: string): ServerInfo | undefined => {
  try {
    const v: unknown = JSON.parse(text)
    if (
      typeof v !== "object" ||
      v === null ||
      !("pid" in v) ||
      typeof v.pid !== "number" ||
      !Number.isInteger(v.pid) ||
      v.pid <= 0 ||
      !("keepSession" in v) ||
      typeof v.keepSession !== "boolean"
    )
      return undefined
    // An optional startedAt (pid-reuse identity check); present but non-numeric is malformed.
    const startedAt =
      "startedAt" in v
        ? typeof v.startedAt === "number" && Number.isFinite(v.startedAt) && v.startedAt > 0
          ? v.startedAt
          : undefined
        : undefined
    if ("startedAt" in v && startedAt === undefined) return undefined
    return { pid: v.pid, keepSession: v.keepSession, startedAt }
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
 * when a browser already listens on the endpoint (verified, not just "something is on the
 * port"), so there is never more than one. The lock is held only while starting: afterwards
 * every client takes it per run, one at a time. Returns the child process AND the port it
 * actually listens on (auto-picked and read from DevToolsActivePort when no port was given).
 */
export const serveBrowser = (o: BrowserOptions) =>
  Effect.gen(function* () {
    const started = yield* Effect.scoped(
      Effect.gen(function* () {
        yield* profileLock(o.profileDir, o.pid)
        if (yield* isBrowserRunning(o.profileDir, o.port)) {
          return yield* new BrowserLaunchError({
            cause: 'a browser is already running on this profile (stop it with "gm stop")',
          })
        }
        const child = yield* spawnChecked(o, !o.headed, false)
        // Explicit port: the endpoint may need a moment to come up, so probe with retries.
        // Automatic port: wait for Chromium to tell us the port it picked, then probe.
        const port = o.port ?? (yield* waitForDevtoolsPort(o.profileDir))
        yield* probeEndpoint(port).pipe(
          Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 60 }),
        )
        yield* Effect.promise(() =>
          writeFile(
            serverFile(o.profileDir),
            JSON.stringify({
              pid: o.pid,
              keepSession: o.keepSession,
              startedAt: Date.now(),
            }),
            // Private: the file names a process to signal and must not be tampered with.
            { mode: 0o600 },
          ),
        )
        return { child, port }
      }),
    )
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        started.child.kill()
        await rm(serverFile(o.profileDir), { force: true })
      }),
    )
    return started
  })

/** What `gm stop` did: stopped something, found nothing, or could not verify the recorded pid. */
export type StopResult =
  | { readonly _tag: "stopped" }
  | { readonly _tag: "none" }
  | { readonly _tag: "unverified"; readonly pid: number }

/** SIGTERM, then wait (up to 10 s) for the process to disappear. */
const signalAndWait = (pid: number) =>
  Effect.promise(async () => {
    process.kill(pid, "SIGTERM")
    for (let i = 0; i < 40 && processAlive(pid); i++) await sleep(250)
  })

/**
 * `gm stop`: ask the running server to shut down. The recorded pid may have been recycled by
 * the OS after a crash, so when the record carries a start time the live process is only
 * signalled if it is old enough to plausibly be the one that wrote the file (see
 * `processElapsedSeconds`); a recycled pid leaves the decision to the user instead of killing
 * an innocent process.
 */
export const stopServer = (profileDir: string) =>
  Effect.gen(function* () {
    const file = serverFile(profileDir)
    const info = yield* Effect.promise(() => readServer(profileDir))
    if (info === undefined) {
      yield* Effect.promise(() => rm(file, { force: true }))
      return { _tag: "none" } as StopResult
    }
    // Record written by an older gm: no start time to verify against, fall back to the old
    // trust-the-pid behaviour (readServer already dropped dead pids).
    if (info.startedAt === undefined) {
      yield* signalAndWait(info.pid)
      return { _tag: "stopped" } as StopResult
    }
    const fileAgeSec = (Date.now() - info.startedAt) / 1000
    const elapsed = yield* Effect.promise(() => processElapsedSeconds(info.pid))
    if (elapsed === undefined) {
      // Cannot verify the identity (ps missing etc.): never signal on a guess.
      return { _tag: "unverified", pid: info.pid } as StopResult
    }
    if (elapsed < fileAgeSec - 5) {
      // The live process is younger than the record: the pid was recycled. Drop the stale
      // file (nothing to stop) but do NOT kill an unrelated process.
      yield* Effect.promise(() => rm(file, { force: true }))
      return { _tag: "none" } as StopResult
    }
    yield* signalAndWait(info.pid)
    return { _tag: "stopped" } as StopResult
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
        const alreadyRunning = yield* isBrowserRunning(o.profileDir, o.port)
        const progress = progressOptions(o)
        const page = yield* withProgress(
          alreadyRunning
            ? "Connecting to the running browser…"
            : "Starting Chromium and opening messages.google.com…",
          Effect.gen(function* () {
            if (!alreadyRunning) {
              yield* Effect.logDebug("starting browser", { headed: o.headed, port: o.port })
              yield* spawnScoped(o)
            }
            // Attach to the port the browser REALLY listens on (explicit, or the one Chromium
            // picked and recorded) and verify it answers as a Chromium debugging endpoint
            // before connecting — a squatter on the port is never trusted. A port is not
            // personal data, so logging it at debug level is fine.
            const port = o.port ?? (yield* waitForDevtoolsPort(o.profileDir))
            yield* Effect.logDebug("resolved debugging port", { port })
            yield* probeEndpoint(port).pipe(
              Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 60 }),
            )
            yield* Effect.logDebug("attaching over CDP")
            // Disconnecting never closes a browser we did not start; ours is killed by the scope.
            const browser = yield* Effect.acquireRelease(
              Effect.tryPromise({
                try: () => chromium.connectOverCDP(endpoint(port)),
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
          "Waiting for the Messages session (another tab may hold it)…",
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
