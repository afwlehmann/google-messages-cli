import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import { explainEmptyList, listConversations, resolveConversation } from "../src/Conversations.js"
import {
  AmbiguousConversation,
  ConversationNotFound,
  SelectorNotFound,
  WebClientError,
} from "../src/Domain.js"
import { BASE_URL } from "../src/Selectors.js"
import type { FixtureConversation } from "./fixtures/messages-app.js"
import { browserAvailable, useBrowser, withApp, type TestApp } from "./helpers/harness.js"

const people: ReadonlyArray<FixtureConversation> = [
  { id: "c1", name: "Alice Smith", snippet: "See you at 5", timestamp: "10:05", unread: true },
  { id: "c2", name: "Bob", snippet: "ok", timestamp: "Yesterday" },
  { id: "c3", name: "Carol", snippet: "call me", timestamp: "Mon", unread: true },
  { id: "c4", name: "Alice Jones", snippet: "thx", timestamp: "Sun" },
  { id: "c5", name: "Dave", snippet: "lol", timestamp: "Sat" },
  { id: "c6", name: "Bobby", snippet: "yo", timestamp: "Fri" },
]

const numbered = (n: number, unread: (i: number) => boolean = () => false) =>
  Array.from({ length: n }, (_, i): FixtureConversation => ({
    id: `n${i + 1}`,
    name: `Person ${i + 1}`,
    unread: unread(i + 1),
  }))

describe.skipIf(!browserAvailable)("listConversations", () => {
  const browser = useBrowser()

  describe.concurrent("parsing", () => {
    it("reads id, name, snippet, timestamp and unread state, normalising whitespace", async () => {
      const options = {
        conversations: [
          {
            id: "c1",
            name: "  Alice \n Smith ",
            snippet: " See  you\n at 5 ",
            timestamp: " 10:05 ",
            unread: true,
          },
          { id: "c2", name: "Bob", snippet: "ok", timestamp: "Yesterday" },
        ],
      }
      await withApp(browser(), options, BASE_URL, async ({ run }) => {
        const result = await run(listConversations({ limit: 10, unreadOnly: false }))
        expect(result.map((c) => ({ ...c }))).toEqual([
          {
            id: "c1",
            name: "Alice Smith",
            snippet: "See you at 5",
            timestamp: "10:05",
            unread: true,
          },
          { id: "c2", name: "Bob", snippet: "ok", timestamp: "Yesterday", unread: false },
        ])
      })
    })

    it("applies limit to the (already complete) list", async () => {
      await withApp(browser(), { conversations: people }, BASE_URL, async ({ run }) => {
        const result = await run(listConversations({ limit: 2, unreadOnly: false }))
        expect(result.map((c) => c.id)).toEqual(["c1", "c2"])
      })
    })

    it("returns an empty list (no hang, no error) when no conversation is left", async () => {
      await withApp(browser(), { conversations: [] }, BASE_URL, async ({ run }) => {
        const result = await run(
          listConversations({ limit: 10, unreadOnly: false, firstRowTimeoutMs: 500 }),
        )
        expect(result).toEqual([])
      })
    })

    it("filters unread conversations", async () => {
      await withApp(browser(), { conversations: people }, BASE_URL, async ({ run }) => {
        const result = await run(listConversations({ limit: 10, unreadOnly: true }))
        expect(result.map((c) => c.id)).toEqual(["c1", "c3"])
        expect(result.every((c) => c.unread)).toBe(true)
      })
    })

    it("applies limit after the unread filter", async () => {
      await withApp(browser(), { conversations: people }, BASE_URL, async ({ run }) => {
        const result = await run(listConversations({ limit: 1, unreadOnly: true }))
        expect(result.map((c) => c.id)).toEqual(["c1"])
      })
    })

    it("de-duplicates by id (first wins)", async () => {
      const options = {
        conversations: [
          { id: "c1", name: "Alice", snippet: "first" },
          { id: "c1", name: "Alice (dup)", snippet: "second" },
          { id: "c2", name: "Bob" },
        ],
      }
      await withApp(browser(), options, BASE_URL, async ({ run }) => {
        const result = await run(listConversations({ limit: 10, unreadOnly: false }))
        expect(result.map((c) => [c.id, c.snippet])).toEqual([
          ["c1", "first"],
          ["c2", "last message of Bob"],
        ])
      })
    })

    it("fails fast when an item has no readable conversation id, instead of skipping it", async () => {
      const options = {
        conversations: [
          { id: "c1", name: "Alice" },
          { id: "", name: "No link target" },
        ],
      }
      await withApp(browser(), options, BASE_URL, async ({ fail }) => {
        const error = await fail(listConversations({ limit: 10, unreadOnly: false }))
        expect(error).toMatchObject({ _tag: "SelectorNotFound", step: "read conversation id" })
      })
    })
  })

  describe.concurrent("lazy loading", () => {
    it("scrolls through all pages until `limit` is reached", async () => {
      const options = { conversations: numbered(12), listPageSize: 5 }
      await withApp(browser(), options, BASE_URL, async ({ run, page }) => {
        const result = await run(listConversations({ limit: 12, unreadOnly: false }))
        expect(result.map((c) => c.id)).toEqual(numbered(12).map((c) => c.id))
        expect(await page.locator("mws-conversation-list-item").count()).toBe(12)
      })
    })

    it("stops loading once `limit` is satisfied and truncates to it", async () => {
      const options = { conversations: numbered(12), listPageSize: 5 }
      await withApp(browser(), options, BASE_URL, async ({ run, page }) => {
        const result = await run(listConversations({ limit: 7, unreadOnly: false }))
        expect(result.map((c) => c.id)).toEqual(["n1", "n2", "n3", "n4", "n5", "n6", "n7"])
        // 5 initially + 1 page; the third page was never requested.
        expect(await page.locator("mws-conversation-list-item").count()).toBe(10)
      })
    })

    it("does not scroll at all when the first page already satisfies the limit", async () => {
      const options = { conversations: numbered(12), listPageSize: 5 }
      await withApp(browser(), options, BASE_URL, async ({ run, page }) => {
        const result = await run(listConversations({ limit: 3, unreadOnly: false }))
        expect(result).toHaveLength(3)
        expect(await page.locator("mws-conversation-list-item").count()).toBe(5)
      })
    })

    it("tolerates a slow lazy load (several empty scrolls before the page arrives)", async () => {
      // Each scroll attempt waits ~500ms; the page only shows up after 1100ms, i.e. after at
      // least two consecutive stalls. A single-stall rule would give up with 5 items.
      const options = { conversations: numbered(8), listPageSize: 5, listLoadDelayMs: 1_100 }
      await withApp(browser(), options, BASE_URL, async ({ run }) => {
        const result = await run(listConversations({ limit: 8, unreadOnly: false }))
        expect(result).toHaveLength(8)
      })
    })

    it("returns what exists when the list is shorter than `limit`", async () => {
      const options = { conversations: numbered(7), listPageSize: 5 }
      await withApp(browser(), options, BASE_URL, async ({ run }) => {
        const result = await run(listConversations({ limit: 50, unreadOnly: false }))
        expect(result).toHaveLength(7)
      })
    })

    it("gives up after three stalls when nothing else ever loads", async () => {
      const options = { conversations: numbered(12), listPageSize: 5, listLoadDelayMs: 600_000 }
      await withApp(browser(), options, BASE_URL, async ({ run }) => {
        const result = await run(listConversations({ limit: 12, unreadOnly: false }))
        expect(result.map((c) => c.id)).toEqual(["n1", "n2", "n3", "n4", "n5"])
      })
    })

    it("keeps loading until enough UNREAD conversations were found", async () => {
      // The first page (n1..n5) is all read; the unread ones sit on later pages.
      const options = {
        conversations: numbered(12, (i) => i === 8 || i === 11),
        listPageSize: 5,
      }
      await withApp(browser(), options, BASE_URL, async ({ run }) => {
        const result = await run(listConversations({ limit: 2, unreadOnly: true }))
        expect(result.map((c) => c.id)).toEqual(["n8", "n11"])
      })
    })

    it("counts unique conversations, not raw list items, towards `limit`", async () => {
      const options = {
        conversations: [
          ...numbered(4),
          { id: "n1", name: "Person 1 again" },
          { id: "n5", name: "Person 5" },
          { id: "n6", name: "Person 6" },
        ],
        listPageSize: 5,
      }
      await withApp(browser(), options, BASE_URL, async ({ run }) => {
        // The first page has 5 raw items but only 4 unique conversations.
        const result = await run(listConversations({ limit: 5, unreadOnly: false }))
        expect(result.map((c) => c.id)).toEqual(["n1", "n2", "n3", "n4", "n5"])
      })
    })
  })
})

describe.skipIf(!browserAvailable)("resolveConversation", () => {
  const browser = useBrowser()
  const open = (body: (t: TestApp) => Promise<void>) =>
    withApp(browser(), { conversations: people }, BASE_URL, body)

  describe.concurrent("lookup", () => {
    it("resolves an id", async () => {
      await open(async ({ run }) => {
        const found = await run(resolveConversation("c3", false))
        expect(found).toMatchObject({ id: "c3", name: "Carol" })
      })
    })

    it("prefers an exact (case-insensitive) name over a longer name containing it", async () => {
      await open(async ({ run }) => {
        // "bob" is a substring of "Bobby" too, but the exact tier decides.
        const found = await run(resolveConversation("bob", false))
        expect(found).toMatchObject({ id: "c2", name: "Bob" })
      })
    })

    it("resolves a unique substring", async () => {
      await open(async ({ run }) => {
        const found = await run(resolveConversation("dav", false))
        expect(found).toMatchObject({ id: "c5", name: "Dave" })
      })
    })

    it("fails with AmbiguousConversation and lists the candidates", async () => {
      await open(async ({ fail }) => {
        const error = await fail(resolveConversation("alice", false))
        expect(error).toBeInstanceOf(AmbiguousConversation)
        expect(error).toMatchObject({
          query: "alice",
          candidates: ["c1 Alice Smith", "c4 Alice Jones"],
        })
      })
    })

    it("fails with ConversationNotFound when nothing matches", async () => {
      await open(async ({ fail }) => {
        const error = await fail(resolveConversation("zed", false))
        expect(error).toBeInstanceOf(ConversationNotFound)
        expect(error).toMatchObject({ query: "zed" })
      })
    })

    it("rejects a partial name when exactOnly is set, but still accepts exact name and id", async () => {
      await open(async ({ run, fail }) => {
        expect(await fail(resolveConversation("dav", true))).toBeInstanceOf(ConversationNotFound)
        expect(await run(resolveConversation("DAVE", true))).toMatchObject({ id: "c5" })
        expect(await run(resolveConversation("c5", true))).toMatchObject({ id: "c5" })
      })
    })

    it("treats an empty or blank query as no match", async () => {
      await open(async ({ fail }) => {
        expect(await fail(resolveConversation("", false))).toBeInstanceOf(ConversationNotFound)
        expect(await fail(resolveConversation("   ", false))).toBeInstanceOf(ConversationNotFound)
      })
    })
  })
})

describe.skipIf(!browserAvailable)("explainEmptyList", () => {
  const browser = useBrowser()
  const notFound = new SelectorNotFound({ step: "wait for conversation list", selector: "x" })

  it("turns Google's own error banner into a WebClientError with its text", async () => {
    await withApp(
      browser(),
      { conversations: people, errorBanner: "Can't reach your phone" },
      BASE_URL,
      async ({ page }) => {
        const error = await Effect.runPromise(
          Effect.flip(Effect.fail(notFound).pipe(explainEmptyList(page))),
        )
        expect(error).toBeInstanceOf(WebClientError)
        expect(error).toMatchObject({ banner: "Can't reach your phone" })
      },
    )
  })

  it("keeps the original error when there is no banner", async () => {
    await withApp(browser(), { conversations: people }, BASE_URL, async ({ page }) => {
      const error = await Effect.runPromise(
        Effect.flip(Effect.fail(notFound).pipe(explainEmptyList(page))),
      )
      expect(error).toBe(notFound)
    })
  })
})
