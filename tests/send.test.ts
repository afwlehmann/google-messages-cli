import { describe, expect, it } from "vitest"
import { Conversation, SelectorNotFound, SendNotVerified } from "../src/Domain.js"
import { sendMessage } from "../src/Messages.js"
import { cleanOutgoing, decideSend, describeSend } from "../src/SendPolicy.js"
import type { FixtureConversation } from "./fixtures/messages-app.js"
import { browserAvailable, useBrowser, withApp } from "./helpers/harness.js"

const conv = (id: string, name = id) =>
  new Conversation({ id, name, snippet: "", timestamp: "", unread: false })

const alice: FixtureConversation = {
  id: "c1",
  name: "Alice",
  messages: [{ sender: "Alice", text: "Hello", time: "09:00" }],
}
const bob: FixtureConversation = { id: "c2", name: "Bob", messages: [{ text: "Hey" }] }

describe("decideSend", () => {
  const base = { text: "hi", yes: false, dryRun: false }
  it("never sends an empty text, even with --yes", () => {
    expect(decideSend({ ...base, text: "  ", yes: true })._tag).toBe("Empty")
  })
  it("--dry-run wins over --yes", () => {
    expect(decideSend({ ...base, yes: true, dryRun: true })._tag).toBe("DryRun")
  })
  it("needs --yes", () => {
    expect(decideSend(base)._tag).toBe("NeedYes")
    expect(decideSend({ ...base, yes: true })._tag).toBe("Proceed")
  })
})

describe("cleanOutgoing / describeSend", () => {
  it("turns line breaks into spaces and drops control characters", () => {
    expect(cleanOutgoing("a\r\n\nb\u0007c\u001b[31m ")).toBe("a bc[31m")
  })
  it("drops C1 and Unicode format characters too", () => {
    expect(cleanOutgoing("a\u009Bb\u202Ec\u200Bd")).toBe("abcd")
  })
  it("keeps collapsing line breaks unchanged", () => {
    expect(cleanOutgoing("a\n\n  b\r\nc")).toBe("a b c")
  })
  it("quotes the text so it cannot forge the confirmation line", () => {
    const line = describeSend({ name: 'Eve" (x)', id: "c9" }, 'hi" to "Bob')
    expect(line).toBe('message "hi\\" to \\"Bob" to "Eve\\" (x)" (c9)')
  })
})

describe.skipIf(!browserAvailable)("sendMessage", () => {
  const browser = useBrowser()

  it("types into the target conversation only and returns once it shows as the newest message", async () => {
    await withApp(browser(), { conversations: [alice, bob] }, undefined, async (t) => {
      await t.run(sendMessage(conv("c2", "Bob"), "On my way"))
      expect(t.app.state.sent).toEqual([{ conversationId: "c2", text: "On my way" }])
      expect(t.app.state.conversations.find((c) => c.id === "c1")?.messages).toHaveLength(1)
    })
  })

  it("fails with SendNotVerified when the message never appears", async () => {
    const options = { conversations: [alice], sendBehavior: "does-nothing" } as const
    await withApp(browser(), options, undefined, async (t) => {
      const error = await t.fail(sendMessage(conv("c1", "Alice"), "hello?"))
      expect(error).toBeInstanceOf(SendNotVerified)
    })
  })

  it("reports a missing compose box as SelectorNotFound without sending", async () => {
    await withApp(browser(), { conversations: [alice], mode: "blank" }, undefined, async (t) => {
      const error = await t.fail(sendMessage(conv("c1", "Alice"), "x"))
      expect(error).toBeInstanceOf(SelectorNotFound)
      expect(t.app.state.sent).toEqual([])
    })
  })
})
