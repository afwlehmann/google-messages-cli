import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { handleUseHere, waitForPaired } from "../src/Browser.js"
import { NotPaired, SelectorNotFound, SessionInUse, WebClientError } from "../src/Domain.js"
import { BASE_URL, selectors } from "../src/Selectors.js"
import { browserAvailable, useBrowser, withApp } from "./helpers/harness.js"

const chat = { id: "c1", name: "Alice", messages: [{ text: "hi" }] }

describe.skipIf(!browserAvailable)("waitForPaired", () => {
  const browser = useBrowser()

  describe.concurrent("session states", () => {
    it("succeeds when the conversation list is rendered", async () => {
      await withApp(browser(), { conversations: [chat] }, BASE_URL, async ({ page, run }) => {
        await expect(run(waitForPaired(page, 2_000))).resolves.toBeUndefined()
      })
    })

    it("fails with NotPaired when Google redirected to the sign-in page", async () => {
      const options = { conversations: [chat], mode: "signed-out-redirect" } as const
      await withApp(browser(), options, BASE_URL, async ({ page, fail }) => {
        expect(page.url()).toContain("accounts.google.com")
        const error = await fail(waitForPaired(page, 500))
        expect(error).toBeInstanceOf(NotPaired)
        expect(error).toMatchObject({ message: expect.stringContaining("gm login") })
      })
    })

    it("fails with NotPaired on the welcome page (session absent or expired)", async () => {
      const options = { conversations: [chat], mode: "welcome" } as const
      await withApp(browser(), options, BASE_URL, async ({ page, fail }) => {
        expect(page.url()).toContain("/web/welcome")
        expect(await fail(waitForPaired(page, 500))).toBeInstanceOf(NotPaired)
      })
    })

    it("fails with NotPaired when the QR pairing screen is visible", async () => {
      const options = { conversations: [chat], mode: "qr" } as const
      await withApp(browser(), options, BASE_URL, async ({ page, fail }) => {
        expect(page.url()).toContain("messages.google.com")
        expect(await fail(waitForPaired(page, 500))).toBeInstanceOf(NotPaired)
      })
    })

    it("fails with SelectorNotFound (with the page URL) when neither list nor sign-in indicators exist", async () => {
      const options = { conversations: [chat], mode: "blank" } as const
      await withApp(browser(), options, BASE_URL, async ({ page, fail }) => {
        const error = await fail(waitForPaired(page, 500))
        expect(error).toBeInstanceOf(SelectorNotFound)
        if (!(error instanceof SelectorNotFound)) return expect.unreachable()
        expect(error.selector).toBe(selectors.conversationList)
        expect(error.step).toContain("wait for conversation list")
        expect(error.step).toContain(BASE_URL)
      })
    })

    it("fails with WebClientError when Google shows its error banner", async () => {
      const options = {
        conversations: [chat],
        hideList: true,
        errorBanner: "You're offline. Check your connection.",
      } as const
      await withApp(browser(), options, BASE_URL, async ({ page, fail }) => {
        const error = await fail(waitForPaired(page, 500))
        expect(error).toBeInstanceOf(WebClientError)
        expect(error).toMatchObject({
          banner: "You're offline. Check your connection.",
        })
      })
    })
  })
})

describe.skipIf(!browserAvailable)("handleUseHere", () => {
  const browser = useBrowser()
  const dialog = "mws-dialog[role='dialog']"

  describe.concurrent("'Use here' dialog", () => {
    it("fails with SessionInUse and does NOT click when takeOver is off", async () => {
      await withApp(
        browser(),
        { conversations: [chat], useHere: true },
        BASE_URL,
        async ({ page, app }) => {
          const error = await Effect.runPromise(Effect.flip(handleUseHere(page, false)))
          expect(error).toBeInstanceOf(SessionInUse)
          expect(error).toMatchObject({ message: expect.stringContaining("--take-over") })
          expect(app.state.useHereClicks).toBe(0)
          await expect(page.locator(dialog).isVisible()).resolves.toBe(true)
        },
      )
    })

    it("waits for a dialog that appears after the list container (no false 'all clear')", async () => {
      await withApp(
        browser(),
        { conversations: [chat], useHere: true, useHereDelayMs: 1_500 },
        BASE_URL,
        async ({ page, app }) => {
          const error = await Effect.runPromise(Effect.flip(handleUseHere(page, false)))
          expect(error).toBeInstanceOf(SessionInUse)
          expect(app.state.useHereClicks).toBe(0)
        },
      )
    })

    it("clicks 'Use here' when takeOver is on", async () => {
      await withApp(
        browser(),
        { conversations: [chat], useHere: true },
        BASE_URL,
        async ({ page, app }) => {
          await Effect.runPromise(handleUseHere(page, true))
          await page.locator(dialog).waitFor({ state: "detached", timeout: 5_000 })
          expect(app.state.useHereClicks).toBe(1)
        },
      )
    })

    it("is a no-op when no dialog is shown (takeOver on or off)", async () => {
      await withApp(browser(), { conversations: [chat] }, BASE_URL, async ({ page, app }) => {
        await Effect.runPromise(handleUseHere(page, false))
        await Effect.runPromise(handleUseHere(page, true))
        expect(app.state.useHereClicks).toBe(0)
      })
    })
  })
})
