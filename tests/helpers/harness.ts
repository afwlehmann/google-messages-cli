import { existsSync } from "node:fs"
import { Effect, Layer } from "effect"
import { chromium, type Browser as PlaywrightBrowser, type Page } from "playwright-core"
import { afterAll, beforeAll } from "vitest"
import { Browser } from "../../src/Browser.js"
import { findBrowser } from "../../src/Executable.js"
import {
  createMessagesApp,
  type FixtureOptions,
  type MessagesApp,
} from "../fixtures/messages-app.js"

export const executablePath = findBrowser(process.env, existsSync)
/** Browser tests are skipped (not failed) when no Chromium-based browser is installed. */
export const browserAvailable = executablePath !== undefined

/** Launch one headless browser for the enclosing describe block; closes it afterwards. */
export const useBrowser = (): (() => PlaywrightBrowser) => {
  let browser: PlaywrightBrowser | undefined
  beforeAll(async () => {
    browser = await chromium.launch({
      ...(executablePath === undefined ? {} : { executablePath }),
      headless: true,
      // Chromium refuses to start its sandbox as root (typical in containers).
      args: process.getuid?.() === 0 ? ["--no-sandbox"] : [],
    })
  })
  afterAll(async () => {
    await browser?.close()
  })
  return () => {
    if (browser === undefined) throw new Error("browser not launched")
    return browser
  }
}

export interface TestApp {
  readonly app: MessagesApp
  readonly page: Page
  /** Run an effect against the page and resolve with its success value. */
  readonly run: <A, E>(effect: Effect.Effect<A, E, Browser>) => Promise<A>
  /** Run an effect that must fail and resolve with its (typed) error. */
  readonly fail: <A, E>(effect: Effect.Effect<A, E, Browser>) => Promise<E>
}

/**
 * Fresh browser context (so: fresh cookies, routes and fixture state) per call. `goto` is the
 * URL to open before the test body runs.
 */
export const withApp = async <T>(
  browser: PlaywrightBrowser,
  options: FixtureOptions,
  goto: string | undefined,
  body: (t: TestApp) => Promise<T>,
): Promise<T> => {
  const context = await browser.newContext()
  try {
    const app = createMessagesApp(options)
    await app.install(context)
    const page = await context.newPage()
    if (goto !== undefined) await page.goto(goto)
    const layer = Layer.succeed(Browser, Browser.of({ page }))
    return await body({
      app,
      page,
      run: (effect) => Effect.runPromise(Effect.provide(effect, layer)),
      fail: (effect) => Effect.runPromise(Effect.flip(Effect.provide(effect, layer))),
    })
  } finally {
    await context.close()
  }
}
