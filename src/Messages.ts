import { Effect } from "effect"
import type { ElementHandle, Page } from "playwright-core"
import { Browser, waitForPaired } from "./Browser.js"
import { listConversations, resolveConversation, readConversationItems } from "./Conversations.js"
import {
  MessageChanged,
  MessageNotFound,
  RecipientNotOffered,
  SendNotVerified,
  UnexpectedDeletion,
  type Conversation,
  SearchHit,
  SelectorNotFound,
} from "./Domain.js"
import { dom } from "./Dom.js"
import {
  cleanText,
  conversationIdFromHref,
  fingerprint,
  removedExactlyOne,
  toMessage,
  type RawMessage,
} from "./Parse.js"
import { BASE_URL, selectors } from "./Selectors.js"

const gotoThread = async (page: Page, id: string, timeout: number) => {
  await page.goto(`${BASE_URL}/${id}`, { waitUntil: "domcontentloaded" })
  await page.locator(selectors.messageRow).first().waitFor({ timeout })
}

/**
 * A thread without any message row is legitimate when its last message was just deleted: either
 * the conversation is gone (the app shows the list without it) or its compose box is shown with
 * nothing above it. Anything else means the UI changed, which must fail loudly.
 */
const threadIsEmpty = async (page: Page, id: string): Promise<boolean> => {
  if (await page.locator(selectors.composeInput).first().isVisible()) return true
  const listShown = await page.locator(selectors.conversationList).first().isVisible()
  const listed = await page
    .locator(selectors.conversationItem)
    .filter({ has: page.locator(`a[href$="/conversations/${id}"]`) })
    .count()
  return listShown && listed === 0
}

/**
 * Open a thread; `false` when it legitimately has no messages (see `threadIsEmpty`). Right after
 * a delete the web app navigates away on its own and can swallow our `goto`, so another failed
 * attempt is retried once from the list page, which lets the app settle.
 */
const openThread = async (page: Page, id: string): Promise<boolean> => {
  try {
    await gotoThread(page, id, 8_000)
    return true
  } catch {
    if (await threadIsEmpty(page, id)) return false
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded" })
    await page.locator(selectors.conversationItem).first().waitFor({ timeout: 15_000 })
    await gotoThread(page, id, 15_000)
    return true
  }
}

const openConversationPage = (page: Page, id: string) =>
  dom("open conversation", selectors.messageRow, async () => {
    if (!(await openThread(page, id))) throw new Error("thread has no messages")
  })

/** Like `openConversationPage`, but an empty or vanished thread is a result (`false`), not an error. */
const openConversationOrEmpty = (page: Page, id: string) =>
  dom("open conversation", selectors.messageRow, () => openThread(page, id))

/**
 * Deleting only needs the conversation's entry in the list, not its messages: some threads (empty
 * ones, for example) never render a message row, which made batch deletes fail at "open conversation".
 */
const openConversationInList = (page: Page, id: string) =>
  dom("open conversation", selectors.conversationItem, async () => {
    await page.goto(`${BASE_URL}/${id}`, { waitUntil: "domcontentloaded" })
    await page
      .locator(selectors.conversationItem)
      .filter({ has: page.locator(`a[href$="/conversations/${id}"]`) })
      .first()
      .waitFor({ timeout: 15_000 })
  })

const readRows = (page: Page): Promise<ReadonlyArray<RawMessage>> =>
  page.locator(selectors.messageRow).evaluateAll(
    (els, sel): RawMessage[] =>
      els.map((el) => ({
        outgoing: el.querySelector(sel.messageOutgoing) !== null,
        sender: el.querySelector(sel.messageSender)?.textContent ?? "",
        text: el.querySelector(sel.messageText)?.textContent ?? "",
        time: el.querySelector(sel.messageTime)?.textContent ?? "",
      })),
    selectors,
  )

const MAX_STALLS = 3
const PACE_MS = 1_000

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
  yield* Effect.logDebug("open conversation", { id: conversation.id })
  if (!(yield* openConversationOrEmpty(page, conversation.id))) return []
  const rows = yield* loadHistory(page, wanted, -1, 0)
  const newest = rows.slice(-wanted)
  return newest.map(toMessage(newest.length))
})

/** How many of the newest messages `find --in` looks through. */
const SEARCH_DEPTH = 500
/** How many conversations a global `find` looks through. */
const SEARCH_CONVERSATIONS = 200

/**
 * Search without the web client's search box (the current UI has none). Without a filter it
 * matches conversation names and the latest message of each; with `inConversation` it matches
 * every message of that conversation (newest `SEARCH_DEPTH`).
 */
export const findMessages = Effect.fn("findMessages")(function* (
  query: string,
  inConversation: string | undefined,
) {
  const needle = query.trim().toLowerCase()
  if (needle === "") return []
  const has = (text: string): boolean => text.toLowerCase().includes(needle)
  if (inConversation !== undefined) {
    const target = yield* resolveConversation(inConversation, false)
    const messages = yield* readMessages(target, SEARCH_DEPTH)
    yield* Effect.logDebug("find: scanned messages", { scanned: messages.length })
    return messages
      .filter((m) => has(m.text))
      .map(
        (m) =>
          new SearchHit({
            conversationId: target.id,
            conversationName: target.name,
            snippet: m.text,
            timestamp: m.time,
          }),
      )
  }
  const all = yield* listConversations({ limit: SEARCH_CONVERSATIONS, unreadOnly: false })
  yield* Effect.logDebug("find: scanned conversations", { scanned: all.length })
  return all
    .filter((c) => has(c.name) || has(c.snippet))
    .map(
      (c) =>
        new SearchHit({
          conversationId: c.id,
          conversationName: c.name,
          snippet: c.snippet,
          timestamp: c.timestamp,
        }),
    )
})

/** Click the delete menu entry and wait for the confirmation dialog's button. */
const openDeleteDialog = (page: Page, menuDelete: string, timeout = 15_000) =>
  dom("confirm delete", selectors.confirmDelete, async () => {
    await page.locator(menuDelete).first().click()
    // Deliberate pacing: destructive steps are never fired back-to-back.
    await page.waitForTimeout(PACE_MS)
    await page.locator(selectors.confirmDelete).first().waitFor({ state: "visible", timeout })
  })

/** Click the dialog's confirm button, then wait until `gone` is detached/hidden. */
const clickConfirm = (page: Page, gone: ElementHandle) =>
  dom("confirm delete", selectors.confirmDelete, async () => {
    await page.locator(selectors.confirmDelete).first().click()
    await gone.waitForElementState("hidden", { timeout: 15_000 })
  })

/** Click through the delete menu entry and dialog, then wait until `gone` is detached/hidden. */
const confirmDeletion = (page: Page, gone: ElementHandle, menuDelete: string) =>
  Effect.gen(function* () {
    yield* openDeleteDialog(page, menuDelete)
    yield* clickConfirm(page, gone)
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
  yield* Effect.logDebug("open conversation", { id: conversation.id })
  yield* openConversationInList(page, conversation.id)
  const before = yield* conversationIds(page)
  yield* Effect.logDebug("delete conversation: before", { conversations: before.length })
  // Exact href match (ids are [A-Za-z0-9_-] only, see Parse.conversationIdFromHref).
  const item = page
    .locator(selectors.conversationItem)
    .filter({ has: page.locator(`a[href$="/conversations/${conversation.id}"]`) })
    .first()
  const openMenu = dom("open conversation menu", selectors.conversationMenuButton, async () => {
    await item.hover()
    const h = await item.elementHandle({ timeout: 10_000 })
    if (h === null) throw new Error("conversation item not found")
    // Scoped to the target item, never the first menu button on the page.
    await item.locator(selectors.conversationMenuButton).first().click()
    return h
  })
  yield* Effect.logDebug("delete: opening menu and confirming")
  // The menu or dialog sometimes does not show up (seen in batch deletes): nothing has been
  // confirmed at that point, so reopening the menu once is safe.
  const handle = yield* Effect.gen(function* () {
    const h = yield* openMenu
    yield* openDeleteDialog(page, selectors.menuDelete, 8_000)
    return h
  }).pipe(
    Effect.catchTag("SelectorNotFound", () =>
      Effect.gen(function* () {
        yield* Effect.logDebug("delete: dialog did not appear, retrying once")
        yield* Effect.promise(() => page.keyboard.press("Escape"))
        const h = yield* openMenu
        yield* openDeleteDialog(page, selectors.menuDelete)
        return h
      }),
    ),
  )
  yield* clickConfirm(page, handle)
  yield* Effect.logDebug("delete: confirmed, verifying")
  // Safety net: exactly the target may have disappeared.
  const after = yield* conversationIds(page)
  const missing = before.filter((id) => id !== conversation.id && !after.includes(id))
  if (missing.length > 0) return yield* new UnexpectedDeletion({ missing })
})

/**
 * Send one text message into an exact, already resolved conversation (the caller has confirmed
 * the text). Succeeds only once there is one more outgoing message with exactly that text.
 */
export const sendMessage = Effect.fn("sendMessage")(function* (
  conversation: Conversation,
  text: string,
) {
  const { page } = yield* Browser
  yield* openConversationPage(page, conversation.id)
  const before = yield* dom("count sent copies", selectors.messageRow, () =>
    countOutgoing(page, text),
  )
  yield* typeAndSend(page, text)
  if (!(yield* sentCopyAppeared(page, text, before))) {
    return yield* new SendNotVerified({ conversation: conversation.id })
  }
})

/**
 * Start a NEW chat with a phone number and send the first message (the caller has validated the
 * number with `normalizePhone` and confirmed the text). The recipient is only accepted when
 * Messages for web offers exactly this number; a suggested contact is never picked.
 */
export const sendToNumber = Effect.fn("sendToNumber")(function* (number: string, text: string) {
  const { page } = yield* Browser
  yield* dom("open new chat", selectors.recipientInput, async () => {
    await page.goto(`${BASE_URL}/new`, { waitUntil: "domcontentloaded" })
    await page.locator(selectors.recipientInput).first().waitFor({ timeout: 20_000 })
  })
  yield* dom("type recipient", selectors.sendToButton, async () => {
    await page.locator(selectors.recipientInput).first().fill(number, { timeout: 10_000 })
    await page.locator(selectors.sendToButton).first().waitFor({ timeout: 10_000 })
  })
  const offered = yield* dom(
    "read offered recipient",
    selectors.sendToButton,
    async () => (await page.locator(selectors.sendToButton).first().textContent()) ?? "",
  )
  // digits only: the button's wording is Google's, but it must name EXACTLY this number
  // (a superstring like `+49 30 99999999` for typed `+49309999999` must be rejected)
  if (offered.replace(/\D/g, "") !== number.replace(/\D/g, "")) {
    return yield* new RecipientNotOffered({ number })
  }
  yield* dom("choose recipient", selectors.sendToButton, () =>
    page.locator(selectors.sendToButton).first().click({ timeout: 10_000 }),
  )
  yield* typeAndSend(page, text)
  if (!(yield* sentCopyAppeared(page, text, 0))) {
    return yield* new SendNotVerified({ conversation: number })
  }
})

const typeAndSend = (page: Page, text: string) =>
  Effect.gen(function* () {
    yield* dom("type message", selectors.composeInput, async () => {
      const input = page.locator(selectors.composeInput).first()
      await input.click({ timeout: 10_000 })
      await input.fill(text, { timeout: 10_000 })
    })
    yield* Effect.logDebug("send: typed, clicking send", { length: text.length })
    yield* dom("click send", selectors.sendButton, () =>
      page.locator(selectors.sendButton).first().click({ timeout: 10_000 }),
    )
  })

/** Verified by counting: more outgoing messages with exactly this text than `before`. */
const sentCopyAppeared = (page: Page, text: string, before: number) =>
  Effect.promise(async () => {
    for (let i = 0; i < 40; i += 1) {
      if ((await countOutgoing(page, text).catch(() => before)) > before) return true
      await page.waitForTimeout(500)
    }
    return false
  })

/** How many loaded outgoing messages consist of exactly `text`. */
const countOutgoing = async (page: Page, text: string): Promise<number> =>
  (await readRows(page)).filter((r) => r.outgoing && cleanText(r.text) === cleanText(text)).length

/** Identity of every loaded message row (oldest first), for before/after comparison. */
const rowKeys = (page: Page) =>
  dom("read message rows", selectors.messageRow, async () =>
    (await readRows(page)).map((r) => `${r.outgoing}|${cleanText(r.text)}|${r.time.trim()}`),
  )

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
  yield* Effect.logDebug("open conversation", { id: conversation.id })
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
  const before = yield* rowKeys(page)
  const handle = yield* dom("open message menu", selectors.messageMenuButton, async () => {
    const h = await row.elementHandle({ timeout: 10_000 })
    if (h === null) throw new Error("message row not found")
    // Work on the element itself, not on `row` (a position): scrolling may lazy-load older
    // history, which would shift every position and could point `row` at another message.
    await h.scrollIntoViewIfNeeded()
    await h.hover()
    const button = await h.$(selectors.messageMenuButton)
    if (button === null) throw new Error("message options button not found")
    // The button is only shown on hover; the click is forced because of its tooltip overlay.
    await button.click({ force: true, timeout: 5_000 })
    return h
  })
  yield* Effect.logDebug("delete: opening menu and confirming")
  yield* confirmDeletion(page, handle, selectors.messageMenuDelete)
  yield* Effect.logDebug("delete: confirmed, verifying")
  // Safety net: exactly the target row may have disappeared (history may still lazy-load).
  const after = yield* rowKeys(page)
  if (!removedExactlyOne(before, after, count - 1 - index)) {
    return yield* new UnexpectedDeletion({
      missing: [`other messages changed: ${before.length} rows before, ${after.length} after`],
    })
  }
})
