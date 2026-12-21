import { Effect } from "effect"
import type { Page } from "playwright-core"
import { Browser } from "./Browser.js"
import {
  AmbiguousConversation,
  Conversation,
  ConversationNotFound,
  SelectorNotFound,
  WebClientError,
} from "./Domain.js"
import { dom } from "./Dom.js"
import {
  cleanText,
  conversationIdFromHref,
  matchConversation,
  toConversation,
  uniqueById,
  type RawConversation,
} from "./Parse.js"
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

/** Longest wait for the next page of the lazily loaded list before counting a stall. */
const GROWTH_WAIT_MS = 2_000

/**
 * Wait until the list holds more than `count` rows. Returns as soon as they arrive (so a fast
 * load is never slowed down) and quietly after the timeout, which the caller counts as a stall.
 */
const waitForGrowth = (page: Page, count: number) =>
  Effect.promise(() =>
    page
      .waitForFunction(
        ({ sel, n }) => document.querySelectorAll(sel).length > n,
        { sel: selectors.conversationItem, n: count },
        { timeout: GROWTH_WAIT_MS },
      )
      .then(
        () => undefined,
        () => undefined,
      ),
  )

/** Unique conversations (after de-duplication) that count towards the requested `limit`. */
const wanted = (raw: ReadonlyArray<RawConversation>, unreadOnly: boolean): number => {
  const all = uniqueById(raw.map(toConversation))
  return unreadOnly ? all.filter((c) => c.unread).length : all.length
}

/**
 * Scroll the (lazily loaded) list until `limit` matching conversations are present or no more
 * load. Progress is judged on unique, filtered conversations: duplicates and (with `unreadOnly`)
 * read conversations must not end the loading early.
 */
const loadUntil = (
  page: Page,
  limit: number,
  unreadOnly: boolean,
  previousCount: number,
  stalls: number,
): Effect.Effect<ReadonlyArray<RawConversation>, SelectorNotFound> =>
  Effect.gen(function* () {
    const items = yield* dom("read conversation list", selectors.conversationItem, () =>
      readConversationItems(page),
    )
    // Fail fast: an item whose id cannot be read must stop the run, never be silently skipped
    // (a skipped conversation could be missing from `list`, or from a delete's safety check).
    if (items.some((i) => conversationIdFromHref(i.href) === "")) {
      return yield* new SelectorNotFound({
        step: "read conversation id",
        selector: selectors.conversationLink,
      })
    }
    const nextStalls = items.length === previousCount ? stalls + 1 : 0
    if (wanted(items, unreadOnly) >= limit || nextStalls >= 3) return items
    yield* dom("scroll conversation list", selectors.conversationItem, () => scrollList(page))
    yield* waitForGrowth(page, items.length)
    return yield* loadUntil(page, limit, unreadOnly, items.length, nextStalls)
  })

/**
 * When the list never shows, say WHY if Google displays an error banner (typically: the phone is
 * offline). Without a banner the original `SelectorNotFound` is kept.
 */
export const explainEmptyList =
  (page: Page) =>
  <A, R>(self: Effect.Effect<A, SelectorNotFound, R>) =>
    self.pipe(
      Effect.catchTag("SelectorNotFound", (notFound) =>
        Effect.promise(() =>
          page
            .locator(selectors.errorBanner)
            .first()
            .innerText({ timeout: 1_000 })
            .then(cleanText, () => ""),
        ).pipe(
          Effect.flatMap((banner) =>
            Effect.fail(banner === "" ? notFound : new WebClientError({ banner })),
          ),
        ),
      ),
    )

export const listConversations = Effect.fn("listConversations")(function* (options: {
  readonly limit: number
  readonly unreadOnly: boolean
  /** How long to wait for the first row before deciding the list is empty (tests shorten it). */
  readonly firstRowTimeoutMs?: number
}) {
  const { page } = yield* Browser
  // No rows is legitimate once the last conversation was deleted: then the list container is
  // shown (and no error banner explains it). Never scroll an empty list: that would wait forever.
  const hasRows = yield* dom("wait for conversation list", selectors.conversationItem, () =>
    page
      .locator(selectors.conversationItem)
      .first()
      .waitFor({ timeout: options.firstRowTimeoutMs ?? 30_000 }),
  ).pipe(
    Effect.as(true),
    explainEmptyList(page),
    Effect.catchTag("SelectorNotFound", (notFound) =>
      Effect.promise(() => page.locator(selectors.conversationList).first().isVisible()).pipe(
        Effect.flatMap((listShown) => (listShown ? Effect.succeed(false) : Effect.fail(notFound))),
      ),
    ),
  )
  if (!hasRows) return []
  const raw = yield* loadUntil(page, options.limit, options.unreadOnly, -1, 0)
  yield* Effect.logDebug("list: loaded conversations", { loaded: raw.length, limit: options.limit })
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
  return yield* pickConversation(query, all, exactOnly)
})

/** Choose the one conversation `query` names among `all`, or fail with a typed reason. */
export const pickConversation = Effect.fn("pickConversation")(function* (
  query: string,
  all: ReadonlyArray<Conversation>,
  exactOnly: boolean,
) {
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
