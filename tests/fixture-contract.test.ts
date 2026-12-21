/**
 * Keeps the fixture and `src/Selectors.ts` in sync: every selector must match at least one
 * element of the fixture DOM in the state where the real app would show it. Editing a selector
 * without updating the fixture makes this fail; adding a selector without a `stage` below fails
 * the typecheck (exhaustive Record) and the runtime check.
 */
import type { Page } from "playwright-core"
import { describe, expect, it } from "vitest"
import { BASE_URL, selectors, type SelectorName } from "../src/Selectors.js"
import type { FixtureOptions } from "./fixtures/messages-app.js"
import { browserAvailable, useBrowser, withApp } from "./helpers/harness.js"

/** Where in the app each selector is visible. */
type Stage =
  | "list" // conversation list page
  | "thread" // an open conversation
  | "qr" // old QR pairing screen
  | "use-here" // "Use here" dialog is showing
  | "error-banner" // Google's own error banner (phone offline etc.)
  | "conversation-menu" // after opening a list item's options menu
  | "conversation-dialog" // after clicking Delete in that menu
  | "message-menu" // after opening a message's options menu
  | "typed" // an open conversation with text in the compose box (send is enabled)
  | "new-chat" // the new-conversation page
  | "new-chat-typed" // ... after a phone number was typed (the "send to" button is offered)

const stages: Record<SelectorName, Stage> = {
  conversationList: "list",
  qrCode: "qr",
  useHereButton: "use-here",
  errorBanner: "error-banner",
  conversationItem: "list",
  conversationLink: "list",
  conversationName: "list",
  conversationSnippet: "list",
  conversationTimestamp: "list",
  conversationUnread: "list",
  messageRow: "thread",
  messageOutgoing: "thread",
  messageText: "thread",
  messageSender: "thread",
  messageTime: "thread",
  messageScroller: "thread",
  conversationMenuButton: "list",
  menuDelete: "conversation-menu",
  messageMenuButton: "thread",
  messageMenuDelete: "message-menu",
  confirmDelete: "conversation-dialog",
  composeInput: "thread",
  sendButton: "typed",
  recipientInput: "new-chat",
  sendToButton: "new-chat-typed",
}

const app: FixtureOptions = {
  conversations: [
    {
      id: "c1",
      name: "Alice",
      unread: true,
      messages: [
        { sender: "Alice", text: "hello world" },
        { outgoing: true, text: "reply" },
      ],
    },
    { id: "c2", name: "Bob", messages: [{ text: "x" }] },
  ],
}

const reach = async (page: Page, stage: Stage): Promise<void> => {
  const first = page.locator(selectors.conversationItem).first()
  switch (stage) {
    case "list":
    case "thread":
    case "qr":
    case "use-here":
    case "error-banner":
      return // the page as loaded already shows them
    case "typed":
      await page.locator(selectors.composeInput).first().fill("draft")
      return
    case "new-chat":
      return
    case "new-chat-typed":
      await page.locator(selectors.recipientInput).first().fill("+493023125000")
      return
    case "message-menu": {
      const row = page.locator(selectors.messageRow).last()
      await row.hover()
      await row.locator(selectors.messageMenuButton).first().click({ force: true })
      return
    }
    case "conversation-menu":
    case "conversation-dialog":
      await first.hover()
      await first.locator(selectors.conversationMenuButton).first().click()
      if (stage === "conversation-dialog") {
        await page.locator(selectors.menuDelete).first().click()
      }
      return
  }
}

const urlFor = (stage: Stage): string =>
  stage === "thread" || stage === "message-menu" || stage === "typed"
    ? `${BASE_URL}/c1`
    : stage === "new-chat" || stage === "new-chat-typed"
      ? `${BASE_URL}/new`
      : BASE_URL

const optionsFor = (stage: Stage): FixtureOptions =>
  stage === "qr"
    ? { ...app, mode: "qr" }
    : stage === "use-here"
      ? { ...app, useHere: true }
      : stage === "error-banner"
        ? { ...app, errorBanner: "Something went wrong" }
        : app

describe.skipIf(!browserAvailable)("fixture contract with src/Selectors.ts", () => {
  const browser = useBrowser()

  it("has a stage for every selector (no selector is left unchecked)", () => {
    expect(Object.keys(stages).sort()).toEqual(Object.keys(selectors).sort())
  })

  describe.concurrent("selectors", () => {
    it.each(Object.entries(selectors))("%s matches the fixture DOM", async (name, value) => {
      const stage = stages[name as SelectorName]
      expect(stage, `selector ${name} has no stage in fixture-contract.test.ts`).toBeDefined()
      await withApp(browser(), optionsFor(stage), urlFor(stage), async ({ page }) => {
        await reach(page, stage)
        const selector = value
        expect(
          await page.locator(selector).count(),
          `no element for ${name} = ${selector} in stage "${stage}"`,
        ).toBeGreaterThan(0)
      })
    })
  })
})
