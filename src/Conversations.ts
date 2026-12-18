import { Effect } from "effect"
import type { Page } from "playwright-core"
import { Browser } from "./Browser.js"
import {
  AmbiguousConversation,
  Conversation,
  ConversationNotFound,
  type SelectorNotFound,
} from "./Domain.js"
import { dom } from "./Dom.js"
import { matchConversation, toConversation, uniqueById, type RawConversation } from "./Parse.js"
import { selectors } from "./Selectors.js"

/** Runs in the browser: must be self-contained, so selectors are passed in. */
export const readConversationItems = (page: Page): Promise<ReadonlyArray<RawConversation>> =>
  page.locator(selectors.conversationItem).evaluateAll(
    (els, sel): RawConversation[] =>
      els.map((el) => ({
        href: el.querySelector(sel.conversationLink)?.getAttribute("href") ?? "",
        name: el.querySelector(sel.conversationName)?.textContent ?? "",
        snippet: el.querySelector(sel.conversationSnippet)?.textContent ?? "",
        timestamp: el.querySelector(sel.conversationTimestamp)?.textContent ?? "",
        unread: el.querySelector(sel.conversationUnread) !== null,
      })),
    selectors,
  )

const scrollList = (page: Page) =>
  page.locator(selectors.conversationItem).last().scrollIntoViewIfNeeded()

/** Scroll the (lazily loaded) list until `limit` items are present or no more load. */
const loadUntil = (
  page: Page,
  limit: number,
  previousCount: number,
  stalls: number,
): Effect.Effect<ReadonlyArray<RawConversation>, SelectorNotFound> =>
  Effect.gen(function* () {
    const items = yield* dom("read conversation list", selectors.conversationItem, () =>
      readConversationItems(page),
    )
    const nextStalls = items.length === previousCount ? stalls + 1 : 0
    if (items.length >= limit || nextStalls >= 3) return items
    yield* dom("scroll conversation list", selectors.conversationItem, () => scrollList(page))
    yield* Effect.sleep("500 millis")
    return yield* loadUntil(page, limit, items.length, nextStalls)
  })

export const listConversations = Effect.fn("listConversations")(function* (options: {
  readonly limit: number
  readonly unreadOnly: boolean
}) {
  const { page } = yield* Browser
  yield* dom("wait for conversation list", selectors.conversationItem, () =>
    page.locator(selectors.conversationItem).first().waitFor({ timeout: 15_000 }),
  )
  const raw = yield* loadUntil(page, options.limit, -1, 0)
  const all = uniqueById(raw.map(toConversation))
  return (options.unreadOnly ? all.filter((c) => c.unread) : all).slice(0, options.limit)
})

/**
 * Resolve a user-supplied id or name to exactly one conversation. Destructive callers pass
 * `exactOnly` so a partial name can never select a conversation to delete.
 */
export const resolveConversation = Effect.fn("resolveConversation")(function* (
  query: string,
  exactOnly: boolean,
) {
  const all: ReadonlyArray<Conversation> = yield* listConversations({
    limit: 200,
    unreadOnly: false,
  })
  const match = matchConversation(query, all, exactOnly)
  switch (match._tag) {
    case "Found":
      return match.conversation
    case "Ambiguous":
      return yield* new AmbiguousConversation({
        query,
        candidates: match.candidates.map((c) => `${c.id} ${c.name}`),
      })
    case "NoMatch":
      return yield* new ConversationNotFound({ query })
  }
})
