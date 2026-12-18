import { Context, Effect, Layer } from "effect"
import { chromium, type Page } from "playwright-core"
import { BrowserLaunchError, NotPaired } from "./Domain.js"
import { BASE_URL, selectors } from "./Selectors.js"

export interface BrowserOptions {
  /** Persistent Chromium user-data dir holding the paired session. */
  readonly profileDir: string
  readonly headed: boolean
  /** Optional Chromium executable (otherwise Playwright's own lookup / PLAYWRIGHT_BROWSERS_PATH). */
  readonly executablePath: string | undefined
  /** Chromium sandbox. Keep on: the page renders untrusted content inside your logged-in session. */
  readonly sandbox: boolean
}

/** Owns the Playwright page for the lifetime of the layer; closes the context on release. */
export class Browser extends Context.Service<Browser, { readonly page: Page }>()(
  "google-messages/Browser",
) {
  /** Launch and open the web client without checking pairing (used by `login`). */
  static readonly layerUnchecked = (options: BrowserOptions) =>
    Layer.effect(
      Browser,
      Effect.gen(function* () {
        const context = yield* Effect.acquireRelease(
          Effect.tryPromise({
            try: () =>
              chromium.launchPersistentContext(options.profileDir, {
                headless: !options.headed,
                chromiumSandbox: options.sandbox,
                acceptDownloads: false,
                ...(options.executablePath === undefined
                  ? {}
                  : { executablePath: options.executablePath }),
              }),
            catch: (cause) => new BrowserLaunchError({ cause }),
          }),
          (ctx) => Effect.promise(() => ctx.close()),
        )
        const page = yield* Effect.tryPromise({
          try: async () => {
            const existing = context.pages()[0]
            const p = existing ?? (await context.newPage())
            await p.goto(BASE_URL)
            return p
          },
          catch: (cause) => new BrowserLaunchError({ cause }),
        })
        return Browser.of({ page })
      }),
    )

  /** Launch and require an already paired profile; fails with `NotPaired` otherwise. */
  static readonly layer = (options: BrowserOptions) =>
    Layer.effect(
      Browser,
      Effect.gen(function* () {
        const browser = yield* Browser
        // Playwright treats 0 as "no timeout", so use a short positive bound: if a QR code
        // is shown we fail quickly instead of waiting for a human.
        yield* waitForPaired(browser.page, 1_000)
        return browser
      }),
    ).pipe(Layer.provide(Browser.layerUnchecked(options)))
}

/**
 * Wait until either the conversation list (paired) or the QR code (not paired) appears.
 * `timeoutMs` bounds how long we wait for pairing to happen when a QR code is shown.
 */
export const waitForPaired = (page: Page, timeoutMs: number) =>
  Effect.tryPromise({
    try: async () => {
      const list = page.locator(selectors.conversationList).first()
      const qr = page.locator(selectors.qrCode).first()
      await list.or(qr).waitFor({ timeout: 30_000 })
      if (await list.isVisible()) return
      await list.waitFor({ timeout: timeoutMs })
    },
    catch: () =>
      new NotPaired({
        message: "Not paired with a phone. Run `google-messages login` and scan the QR code.",
      }),
  })
