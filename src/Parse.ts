import { createHash } from "node:crypto"
import { Conversation, Message, SearchHit } from "./Domain.js"

/** Raw shape read out of the DOM by `evaluateAll`; parsed into domain types below. */
export interface RawConversation {
  readonly href: string
  readonly name: string
  readonly snippet: string
  readonly timestamp: string
  readonly unread: boolean
}

export interface RawMessage {
  readonly outgoing: boolean
  readonly sender: string
  readonly text: string
  readonly time: string
}

const CONVERSATION_PATH = /\/conversations\/([A-Za-z0-9_-]+)(?:[/?#]|$)/

/** Extract the conversation id from a link href; empty string when the href does not match. */
export const conversationIdFromHref = (href: string): string =>
  CONVERSATION_PATH.exec(href)?.[1] ?? ""

/**
 * Remove C0/C1 control characters (incl. ESC, so terminal escape sequences are defanged) plus
 * Unicode format characters (bidi controls, zero-width characters, BOM, soft hyphen, ...) but
 * keep \n and \t. Message content comes from untrusted remote parties.
 */
// eslint-disable-next-line no-control-regex
export const stripControl = (s: string): string =>
  s.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, "").replace(/\p{Cf}/gu, "")

const clean = (s: string): string => stripControl(s).replace(/\s+/g, " ").trim()

/** Normalised message body, shared by reading and by the delete-time fingerprint check. */
export const cleanText = (s: string): string => stripControl(s).trim()

/**
 * Short content fingerprint binding a delete to the exact message the user reviewed. 64-bit
 * (16 hex chars): a remote party could otherwise craft birthday collisions at ~2^16 messages,
 * which would weaken the single-message delete binding.
 */
export const fingerprint = (text: string): string =>
  createHash("sha256").update(cleanText(text)).digest("hex").slice(0, 16)

export const toConversation = (raw: RawConversation): Conversation =>
  new Conversation({
    id: conversationIdFromHref(raw.href),
    name: clean(raw.name),
    snippet: clean(raw.snippet),
    timestamp: clean(raw.timestamp),
    unread: raw.unread,
  })

/**
 * `count` is the number of rows being mapped (oldest first). Indexes count from the NEWEST
 * message (0 = newest), so they stay stable however much older history is loaded.
 */
export const toMessage =
  (count: number) =>
  (raw: RawMessage, i: number): Message =>
    new Message({
      index: count - 1 - i,
      direction: raw.outgoing ? "outgoing" : "incoming",
      sender: raw.outgoing ? "me" : clean(raw.sender),
      text: cleanText(raw.text),
      time: clean(raw.time),
    })

/** Drop conversations whose id could not be derived, de-duplicating by id (first wins). */
export const uniqueById = <T extends { readonly id: string }>(
  items: ReadonlyArray<T>,
): ReadonlyArray<T> =>
  items.filter((c, i) => c.id !== "" && items.findIndex((o) => o.id === c.id) === i)

export type Match =
  | { readonly _tag: "Found"; readonly conversation: Conversation }
  | { readonly _tag: "Ambiguous"; readonly candidates: ReadonlyArray<Conversation> }
  | { readonly _tag: "NoMatch" }

const toMatch = (hits: ReadonlyArray<Conversation>): Match =>
  hits[0] === undefined
    ? { _tag: "NoMatch" }
    : hits.length === 1
      ? { _tag: "Found", conversation: hits[0] }
      : { _tag: "Ambiguous", candidates: hits }

/**
 * Match by id, then exact name (case-insensitive), then - unless `exactOnly` - name substring.
 * The first tier with any hit decides; several hits in that tier are `Ambiguous`, never
 * silently resolved. An empty query matches nothing.
 */
export const matchConversation = (
  query: string,
  items: ReadonlyArray<Conversation>,
  exactOnly: boolean,
): Match => {
  const q = query.trim().toLowerCase()
  if (q === "") return { _tag: "NoMatch" }
  const tiers = [
    items.filter((c) => c.id === query.trim()),
    items.filter((c) => c.name.toLowerCase() === q),
    ...(exactOnly ? [] : [items.filter((c) => c.name.toLowerCase().includes(q))]),
  ]
  return toMatch(tiers.find((t) => t.length > 0) ?? [])
}

/**
 * Did deleting row `removed` remove exactly that row and nothing else? `before`/`after` are row
 * keys (oldest first). Lazy loading may add older rows at the top and new messages may arrive at
 * the bottom, so the survivors only need to appear as one contiguous block inside `after`.
 */
export const removedExactlyOne = (
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
  removed: number,
): boolean => {
  const expected = before.filter((_, i) => i !== removed)
  return Array.from({ length: after.length - expected.length + 1 }, (_, k) => k).some((k) =>
    expected.every((key, i) => after[k + i] === key),
  )
}
