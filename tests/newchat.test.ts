import { describe, expect, it } from "vitest"
import { RecipientNotOffered, SendNotVerified } from "../src/Domain.js"
import { sendToNumber } from "../src/Messages.js"
import { describeNewChat, normalizePhone } from "../src/SendPolicy.js"
import { browserAvailable, useBrowser, withApp } from "./helpers/harness.js"

describe("normalizePhone", () => {
  it("accepts international numbers and strips separators", () => {
    expect(normalizePhone("+49 170 1234567")).toBe("+491701234567")
    expect(normalizePhone("+49 (170) 123-45.67")).toBe("+491701234567")
  })

  it("rejects names, local numbers, short numbers and junk", () => {
    for (const bad of [
      "Alice",
      "0170 1234567",
      "+0123456789",
      "+49",
      "+49abc1234567",
      "",
      "+" + "1".repeat(16),
    ]) {
      expect(normalizePhone(bad), bad).toBeUndefined()
    }
  })
})

describe("describeNewChat", () => {
  it("quotes the text so it cannot forge the confirmation line", () => {
    expect(describeNewChat("+491701234567", 'hi" to "Bob')).toBe(
      'message "hi\\" to \\"Bob" to NEW chat with +491701234567',
    )
  })

  it("names the address-book entry a number was resolved from", () => {
    expect(describeNewChat("+491701234567", "hi", 'Maria "M"')).toBe(
      'message "hi" to NEW chat with +491701234567 ("Maria \\"M\\"" from your address book)',
    )
  })
})

describe.skipIf(!browserAvailable)("sendToNumber", () => {
  const browser = useBrowser()
  const onNew = "https://messages.google.com/web/conversations/new"

  it("chooses exactly the typed number as recipient and sends the first message", async () => {
    await withApp(browser(), { conversations: [] }, onNew, async (t) => {
      await t.run(sendToNumber("+493023125000", "Hallo neu"))
      expect(t.app.state.sentNew).toEqual([{ number: "+493023125000", text: "Hallo neu" }])
    })
  })

  it("sends nothing when Messages offers a different recipient than the number", async () => {
    await withApp(browser(), { conversations: [], newChatOffers: "other" }, onNew, async (t) => {
      const error = await t.fail(sendToNumber("+493023125000", "x"))
      expect(error).toBeInstanceOf(RecipientNotOffered)
      expect(t.app.state.sentNew).toEqual([])
    })
  })

  it("rejects an offered number that merely CONTAINS the typed digits (superstring)", async () => {
    // the fixture offers `Send to +49 30 99999999 (someone else)` (12 digits); the typed number
    // has 11 digits that are a substring of those — the old `includes` check accepted it
    await withApp(browser(), { conversations: [], newChatOffers: "other" }, onNew, async (t) => {
      const error = await t.fail(sendToNumber("+49309999999", "x"))
      expect(error).toBeInstanceOf(RecipientNotOffered)
      expect(t.app.state.sentNew).toEqual([])
    })
  })

  it("fails with SendNotVerified when the message never appears", async () => {
    await withApp(
      browser(),
      { conversations: [], sendBehavior: "does-nothing" },
      onNew,
      async (t) => {
        const error = await t.fail(sendToNumber("+493023125000", "y"))
        expect(error).toBeInstanceOf(SendNotVerified)
      },
    )
  })
})
