import { Effect } from "effect"
import type { ElementHandle, Page } from "playwright-core"
import { Browser, waitForPaired } from "./Browser.js"
import { resolveConversation, readConversationItems } from "./Conversations.js"
import {
  MessageChanged,
  MessageNotFound,
  UnexpectedDeletion,
  type Conversation,
  type SelectorNotFound,
} from "./Domain.js"
import { dom } from "./Dom.js"
import {
  conversationIdFromHref,
  fingerprint,
  toMessage,
  toSearchHit,
  type RawMessage,
} from "./Parse.js"
import { BASE_URL, selectors } from "./Selectors.js"

const openConversationPage = (page: Page, id: string) =>
  dom("open conversation", selectors.messageRow, async () => {
    await page.goto(`${BASE_URL}/${id}`)
    await page.locator(selectors.messageRow).first().waitFor({ timeout: 15_000 })
  })

const readRows = (page: Page): Promise<ReadonlyArray<RawMessage>> =>
  page.locator(selectors.messageRow).evaluateAll(
    (els, sel): RawMessage[] =>
      els.map((el) => ({
        outgoing: el.classList.contains(sel.messageOutgoingClass),
        sender: el.querySelector(sel.messageSender)?.textContent ?? "",
        text: el.querySelector(sel.messageText)?.textContent ?? "",
        time: el.querySelector(sel.messageTime)?.textContent ?? "",
      })),
    selectors,
  )

const MAX_STALLS = 3

/**
 * Scroll to the top of the thread until `limit` rows are loaded. Lazy loading can be slow, so
 * history only counts as exhausted after `MAX_STALLS` consecutive scrolls without new rows.
 */
const loadHistory = (
  page: Page,
  limit: number,
  previousCount: number,
  stalls: number,
): Effect.Effect<ReadonlyArray<RawMessage>, SelectorNotFound> =>
  Effect.gen(function* () {
    const rows = yield* dom("read messages", selectors.messageRow, () => readRows(page))
    const nextStalls = rows.length === previousCount ? stalls + 1 : 0
    if (rows.length >= limit || nextStalls >= MAX_STALLS) return rows
    yield* dom("scroll message history", selectors.messageRow, () =>
      page.locator(selectors.messageRow).first().scrollIntoViewIfNeeded(),
    )
    yield* Effect.sleep("500 millis")
    return yield* loadHistory(page, limit, rows.length, nextStalls)
  })

/**
 * Read the newest `limit` messages of a conversation, oldest first. `Message.index` counts from
 * the newest message (0 = newest), so it stays valid however much history was loaded.
 */
export const readMessages = Effect.fn("readMessages")(function* (
  conversation: Conversation,
  limit: number,
) {
  const wanted = Math.max(1, limit)
  const { page } = yield* Browser
  yield* openConversationPage(page, conversation.id)
  const rows = yield* loadHistory(page, wanted, -1, 0)
  const newest = rows.slice(-wanted)
  return newest.map(toMessage(newest.length))
})

/** Full-text search through the web client's search box. */
export const findMessages = Effect.fn("findMessages")(function* (
  query: string,
  inConversation: string | undefined,
) {
  const { page } = yield* Browser
  yield* waitForPaired(page, 1_000)
  // Resolve the filter first: afterwards the page shows search results, not the conversation list.
  const target =
    inConversation === undefined ? undefined : yield* resolveConversation(inConversation, false)
  yield* dom("open search", selectors.searchButton, async () => {
    await page.goto(BASE_URL)
    await page.locator(selectors.searchButton).first().click()
    await page.locator(selectors.searchInput).first().fill(query)
    await page.keyboard.press("Enter")
    await page.locator(selectors.searchResult).first().waitFor({ timeout: 15_000 })
  })
  const raw = yield* dom("read search results", selectors.searchResult, () =>
    readConversationItems(page),
  )
  const hits = raw.map(toSearchHit).filter((h) => h.conversationId !== "")
  return target === undefined ? hits : hits.filter((h) => h.conversationId === target.id)
})

/** Click through the delete menu entry and dialog, then wait until `gone` is detached/hidden. */
const confirmDeletion = (page: Page, gone: ElementHandle) =>
  dom("confirm delete", selectors.confirmDelete, async () => {
    await page.locator(selectors.menuDelete).first().click()
    await page.locator(selectors.confirmDelete).first().click()
    await gone.waitForElementState("hidden", { timeout: 15_000 })
  })

const conversationIds = (page: Page) =>
  dom("read conversation list", selectors.conversationItem, async () =>
    (await readConversationItems(page)).map((r) => conversationIdFromHref(r.href)),
  )

/** Irreversibly delete a whole conversation (caller is responsible for confirmation). */
export const deleteConversation = Effect.fn("deleteConversation")(function* (
  conversation: Conversation,
) {
  const { page } = yield* Browser
  yield* openConversationPage(page, conversation.id)
  const before = yield* conversationIds(page)
  // Exact href match (ids are [A-Za-z0-9_-] only, see Parse.conversationIdFromHref).
  const item = page
    .locator(selectors.conversationItem)
    .filter({ has: page.locator(`a[href$="/conversations/${conversation.id}"]`) })
    .first()
  const handle = yield* dom(
    "open conversation menu",
    selectors.conversationMenuButton,
    async () => {
      await item.hover()
      const h = await item.elementHandle({ timeout: 10_000 })
      if (h === null) throw new Error("conversation item not found")
      // Scoped to the target item, never the first menu button on the page.
      await item.locator(selectors.conversationMenuButton).first().click()
      return h
    },
  )
  yield* confirmDeletion(page, handle)
  // Safety net: exactly the target may have disappeared.
  const after = yield* conversationIds(page)
  const missing = before.filter((id) => id !== conversation.id && !after.includes(id))
  if (missing.length > 0) return yield* new UnexpectedDeletion({ missing })
})

/**
 * Irreversibly delete one message, addressed by its index from `readMessages` (0 = newest).
 * `expected` is the fingerprint of the message text the user reviewed (see `Parse.fingerprint`);
 * the row is re-read here and the delete is aborted if it differs.
 */
export const deleteMessage = Effect.fn("deleteMessage")(function* (
  conversation: Conversation,
  index: number,
  expected: string,
) {
  const { page } = yield* Browser
  yield* openConversationPage(page, conversation.id)
  yield* loadHistory(page, index + 1, -1, 0)
  const rows = page.locator(selectors.messageRow)
  const count = yield* dom("count messages", selectors.messageRow, () => rows.count())
  if (index < 0 || index >= count) return yield* new MessageNotFound({ index })
  const row = rows.nth(count - 1 - index)
  const text = yield* dom(
    "read message text",
    selectors.messageText,
    async () => (await row.locator(selectors.messageText).first().textContent()) ?? "",
  )
  if (fingerprint(text) !== expected) return yield* new MessageChanged({ index, expected })
  const handle = yield* dom("open message menu", selectors.messageRow, async () => {
    const h = await row.elementHandle({ timeout: 10_000 })
    if (h === null) throw new Error("message row not found")
    await row.click({ button: "right" })
    return h
  })
  yield* confirmDeletion(page, handle)
})
