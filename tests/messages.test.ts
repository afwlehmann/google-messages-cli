import { describe, expect, it } from "vitest"
import {
  Conversation,
  ConversationNotFound,
  MessageChanged,
  MessageNotFound,
  SelectorNotFound,
  UnexpectedDeletion,
} from "../src/Domain.js"
import { deleteConversation, deleteMessage, findMessages, readMessages } from "../src/Messages.js"
import { fingerprint } from "../src/Parse.js"
import { BASE_URL } from "../src/Selectors.js"
import type { FixtureConversation, FixtureMessage } from "./fixtures/messages-app.js"
import { browserAvailable, useBrowser, withApp, type TestApp } from "./helpers/harness.js"

const conv = (id: string, name = id) =>
  new Conversation({ id, name, snippet: "", timestamp: "", unread: false })

const alice: FixtureConversation = {
  id: "c1",
  name: "Alice",
  messages: [
    { sender: "Alice", text: "Hello", time: "09:00" },
    { outgoing: true, text: "Hi Alice", time: "09:01" },
    { sender: "Alice", text: "Lunch tomorrow?", time: "09:02" },
    { outgoing: true, text: "Sure", time: "09:03" },
    { sender: "Alice", text: "Great, noon", time: "09:05" },
  ],
}

/** `m0` (oldest) .. `m<n-1>` (newest). */
const history = (n: number): ReadonlyArray<FixtureMessage> =>
  Array.from({ length: n }, (_, i) => ({ text: `m${i}`, time: `t${i}` }))

const withHistory = (n: number): FixtureConversation => ({
  id: "c1",
  name: "Alice",
  messages: history(n),
})

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/

describe.skipIf(!browserAvailable)("readMessages", () => {
  const browser = useBrowser()
  const open = (
    conversation: FixtureConversation,
    body: (t: TestApp) => Promise<void>,
    extra: { readonly historyPageSize?: number; readonly historyLoadDelayMs?: number } = {},
  ) => withApp(browser(), { conversations: [conversation], ...extra }, BASE_URL, body)

  describe.concurrent("content", () => {
    it("returns messages oldest first with index 0 = newest, direction, sender and time", async () => {
      await open(alice, async ({ run }) => {
        const result = await run(readMessages(conv("c1"), 10))
        expect(result.map((m) => ({ ...m }))).toEqual([
          { index: 4, direction: "incoming", sender: "Alice", text: "Hello", time: "09:00" },
          { index: 3, direction: "outgoing", sender: "me", text: "Hi Alice", time: "09:01" },
          {
            index: 2,
            direction: "incoming",
            sender: "Alice",
            text: "Lunch tomorrow?",
            time: "09:02",
          },
          { index: 1, direction: "outgoing", sender: "me", text: "Sure", time: "09:03" },
          { index: 0, direction: "incoming", sender: "Alice", text: "Great, noon", time: "09:05" },
        ])
      })
    })

    it("strips control characters (escape sequences) from hostile text and sender", async () => {
      const hostile: FixtureConversation = {
        id: "c1",
        name: "Mallory",
        messages: [
          {
            sender: "Mal\u001b]0;pwned\u0007lory\u009b",
            text: "\u001b[31mred\u001b[0m\u0007bell\u0000nul\nline2\tTab\u007f",
          },
        ],
      }
      await open(hostile, async ({ run }) => {
        const [message] = await run(readMessages(conv("c1"), 5))
        expect(message?.text).toBe("[31mred[0mbellnul\nline2\tTab")
        expect(message?.sender).toBe("Mal]0;pwnedlory")
        expect(message?.text).not.toMatch(CONTROL)
        expect(message?.sender).not.toMatch(CONTROL)
      })
    })

    it("returns only the newest `limit` messages, keeping index relative to the newest", async () => {
      await open(alice, async ({ run }) => {
        const result = await run(readMessages(conv("c1"), 2))
        expect(result.map((m) => [m.index, m.text])).toEqual([
          [1, "Sure"],
          [0, "Great, noon"],
        ])
      })
    })

    it.each([0, -3])("treats limit %d as 1", async (limit) => {
      await open(alice, async ({ run }) => {
        const result = await run(readMessages(conv("c1"), limit))
        expect(result.map((m) => [m.index, m.text])).toEqual([[0, "Great, noon"]])
      })
    })
  })

  describe.concurrent("history lazy loading", () => {
    it("scrolls up to load older pages until `limit` is reached", async () => {
      await open(
        withHistory(14),
        async ({ run, page }) => {
          const result = await run(readMessages(conv("c1"), 12))
          expect(result.map((m) => m.text)).toEqual(
            history(14)
              .slice(2)
              .map((m) => m.text),
          )
          expect(result.map((m) => m.index)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0])
          // 5 + 5 + 4 loaded; the third page was needed to get 12.
          expect(await page.locator("mws-message-wrapper").count()).toBe(14)
        },
        { historyPageSize: 5 },
      )
    })

    it("does not load older history when the newest page is enough", async () => {
      await open(
        withHistory(14),
        async ({ run, page }) => {
          const result = await run(readMessages(conv("c1"), 3))
          expect(result.map((m) => m.text)).toEqual(["m11", "m12", "m13"])
          expect(await page.locator("mws-message-wrapper").count()).toBe(5)
        },
        { historyPageSize: 5 },
      )
    })

    it("tolerates slow history loading (several empty scrolls before older rows arrive)", async () => {
      await open(
        withHistory(9),
        async ({ run }) => {
          const result = await run(readMessages(conv("c1"), 9))
          expect(result.map((m) => m.text)).toEqual(history(9).map((m) => m.text))
        },
        { historyPageSize: 5, historyLoadDelayMs: 1_100 },
      )
    })

    it("returns the whole thread when history is shorter than `limit`", async () => {
      await open(
        withHistory(7),
        async ({ run }) => {
          const result = await run(readMessages(conv("c1"), 100))
          expect(result.map((m) => [m.index, m.text])).toEqual([
            [6, "m0"],
            [5, "m1"],
            [4, "m2"],
            [3, "m3"],
            [2, "m4"],
            [1, "m5"],
            [0, "m6"],
          ])
        },
        { historyPageSize: 4 },
      )
    })
  })
})

describe.skipIf(!browserAvailable)("findMessages", () => {
  const browser = useBrowser()
  const conversations: ReadonlyArray<FixtureConversation> = [
    {
      id: "c1",
      name: "Alice",
      snippet: "Lunch tomorrow?",
      timestamp: "09:02",
      messages: [{ text: "Lunch tomorrow?", time: "09:02" }, { text: "unrelated" }],
    },
    {
      id: "c2",
      name: "Bob",
      snippet: "Dinner",
      timestamp: "Mon",
      messages: [{ text: "we had lunch at noon", time: "Mon" }, { text: "Dinner" }],
    },
    { id: "c3", name: "Lunchbox Co", snippet: "Nothing", messages: [{ text: "Nothing to see" }] },
  ]
  const open = (body: (t: TestApp) => Promise<void>) =>
    withApp(browser(), { conversations }, BASE_URL, body)

  describe.concurrent("find", () => {
    it("matches conversation names and latest messages case-insensitively", async () => {
      await open(async ({ run }) => {
        const hits = await run(findMessages("LUNCH", undefined))
        expect(hits.map((h) => h.conversationId)).toEqual(["c1", "c3"])
        expect(hits[0]).toMatchObject({ conversationName: "Alice", snippet: "Lunch tomorrow?" })
      })
    })

    it("searches every message of one conversation with --in, resolved by name", async () => {
      await open(async ({ run }) => {
        const hits = await run(findMessages("lunch", "bob"))
        expect(hits.map((h) => ({ ...h }))).toEqual([
          {
            conversationId: "c2",
            conversationName: "Bob",
            snippet: "we had lunch at noon",
            timestamp: "Mon",
          },
        ])
      })
    })

    it("returns nothing for an empty query", async () => {
      await open(async ({ run }) => {
        expect(await run(findMessages("  ", undefined))).toEqual([])
      })
    })

    it("fails with ConversationNotFound for an unknown filter", async () => {
      await open(async ({ fail }) => {
        expect(await fail(findMessages("lunch", "Nobody"))).toBeInstanceOf(ConversationNotFound)
      })
    })
  })
})

describe.skipIf(!browserAvailable)("deleteConversation", () => {
  const browser = useBrowser()
  const withMessage = (id: string, name: string): FixtureConversation => ({
    id,
    name,
    messages: [{ text: `hello from ${name}` }],
  })
  const five = ["Alice", "Bob", "Carol", "Dave", "Eve"].map((n, i) => withMessage(`c${i + 1}`, n))
  const listedIds = (page: TestApp["page"]) =>
    page
      .locator("mws-conversation-list-item")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-id")))

  describe.concurrent("honest delete", () => {
    it("removes only the target, not the first conversation on the page", async () => {
      await withApp(browser(), { conversations: five }, undefined, async ({ app, page, run }) => {
        await run(deleteConversation(conv("c3", "Carol")))
        expect(app.state.deletedConversationIds).toEqual(["c3"])
        expect(app.state.conversations.map((c) => c.id)).toEqual(["c1", "c2", "c4", "c5"])
        expect(await listedIds(page)).toEqual(["c1", "c2", "c4", "c5"])
      })
    })

    it("deletes the last conversation of the list", async () => {
      await withApp(browser(), { conversations: five }, undefined, async ({ app, run }) => {
        await run(deleteConversation(conv("c5", "Eve")))
        expect(app.state.deletedConversationIds).toEqual(["c5"])
        expect(app.state.conversations.map((c) => c.id)).toEqual(["c1", "c2", "c3", "c4"])
      })
    })

    it("addresses the conversation by id even when names are identical", async () => {
      const twins = [
        withMessage("a1", "Alex"),
        withMessage("a2", "Alex"),
        withMessage("a3", "Alex"),
      ]
      await withApp(browser(), { conversations: twins }, undefined, async ({ app, run }) => {
        await run(deleteConversation(conv("a2", "Alex")))
        expect(app.state.deletedConversationIds).toEqual(["a2"])
        expect(app.state.conversations.map((c) => c.id)).toEqual(["a1", "a3"])
      })
    })
  })

  describe.concurrent("faulty UI", () => {
    it("fails with UnexpectedDeletion when another conversation vanished as well", async () => {
      const options = { conversations: five, deleteBehavior: "also-deletes-next" } as const
      await withApp(browser(), options, undefined, async ({ app, fail }) => {
        const error = await fail(deleteConversation(conv("c2", "Bob")))
        expect(error).toBeInstanceOf(UnexpectedDeletion)
        expect(error).toMatchObject({ missing: ["c3"] })
        expect(app.state.deletedConversationIds).toEqual(["c2", "c3"])
      })
    })

    it("fails with SelectorNotFound when the conversation never disappears", async () => {
      const options = { conversations: five, deleteBehavior: "does-nothing" } as const
      await withApp(browser(), options, undefined, async ({ app, fail }) => {
        const error = await fail(deleteConversation(conv("c3", "Carol")))
        expect(error).toBeInstanceOf(SelectorNotFound)
        expect(error).toMatchObject({ step: "confirm delete" })
        expect(app.state.conversations).toHaveLength(5)
      })
    })
  })
})

describe.skipIf(!browserAvailable)("deleteMessage", () => {
  const browser = useBrowser()
  const texts = (t: TestApp, id = "c1") =>
    t.app.state.conversations.find((c) => c.id === id)?.messages.map((m) => m.text)
  const noOverlay = (t: TestApp) => t.page.locator("[role='menu'], [role='dialog']").count()

  describe.concurrent("fingerprint-guarded delete", () => {
    it("deletes exactly the row at the index (counted from newest) when the fingerprint matches", async () => {
      await withApp(browser(), { conversations: [alice] }, undefined, async (t) => {
        await t.run(deleteMessage(conv("c1"), 1, fingerprint("Sure")))
        expect(texts(t)).toEqual(["Hello", "Hi Alice", "Lunch tomorrow?", "Great, noon"])
        expect(t.app.state.deletedMessageIds).toEqual(["c1-m3"])
        expect(await t.page.locator("mws-message-wrapper").count()).toBe(4)
      })
    })

    it("deletes the newest message at index 0", async () => {
      await withApp(browser(), { conversations: [alice] }, undefined, async (t) => {
        await t.run(deleteMessage(conv("c1"), 0, fingerprint("Great, noon")))
        expect(t.app.state.deletedMessageIds).toEqual(["c1-m4"])
      })
    })

    it("targets the row by position when several messages have identical text", async () => {
      const twins: FixtureConversation = {
        id: "c1",
        name: "Alice",
        messages: [{ text: "ok" }, { text: "ok" }, { text: "other" }],
      }
      await withApp(browser(), { conversations: [twins] }, undefined, async (t) => {
        await t.run(deleteMessage(conv("c1"), 1, fingerprint("ok")))
        expect(t.app.state.deletedMessageIds).toEqual(["c1-m1"])
        expect(texts(t)).toEqual(["ok", "other"])
      })
    })

    it("loads older history when the index is beyond the first page", async () => {
      const options = { conversations: [withHistory(12)], historyPageSize: 5 }
      await withApp(browser(), options, undefined, async (t) => {
        // index 9 from the newest of 12 messages is m2, which starts out unloaded.
        await t.run(deleteMessage(conv("c1"), 9, fingerprint("m2")))
        expect(t.app.state.deletedMessageIds).toEqual(["c1-m2"])
        expect(texts(t)).toEqual(
          history(12)
            .map((m) => m.text)
            .filter((x) => x !== "m2"),
        )
      })
    })

    it("aborts with MessageChanged and deletes NOTHING when the fingerprint differs", async () => {
      await withApp(browser(), { conversations: [alice] }, undefined, async (t) => {
        const expected = fingerprint("Something else")
        const error = await t.fail(deleteMessage(conv("c1"), 1, expected))
        expect(error).toBeInstanceOf(MessageChanged)
        expect(error).toMatchObject({ index: 1, expected })
        expect(t.app.state.deletedMessageIds).toEqual([])
        expect(texts(t)).toHaveLength(5)
        expect(await noOverlay(t)).toBe(0)
      })
    })

    it("fails with MessageNotFound when the index is past the oldest message", async () => {
      await withApp(browser(), { conversations: [alice] }, undefined, async (t) => {
        const error = await t.fail(deleteMessage(conv("c1"), 5, fingerprint("Hello")))
        expect(error).toBeInstanceOf(MessageNotFound)
        expect(error).toMatchObject({ index: 5 })
        expect(t.app.state.deletedMessageIds).toEqual([])
      })
    })

    it("fails with MessageNotFound for a negative index", async () => {
      await withApp(browser(), { conversations: [alice] }, undefined, async (t) => {
        const error = await t.fail(deleteMessage(conv("c1"), -1, fingerprint("Great, noon")))
        expect(error).toBeInstanceOf(MessageNotFound)
        expect(t.app.state.deletedMessageIds).toEqual([])
      })
    })
  })
})
