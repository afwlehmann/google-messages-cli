import { stripControl } from "./Parse.js"

export interface SendRequest {
  readonly text: string
  readonly yes: boolean
  readonly dryRun: boolean
}

export type SendDecision =
  | { readonly _tag: "Empty" }
  | { readonly _tag: "DryRun" }
  | { readonly _tag: "NeedYes" }
  | { readonly _tag: "Proceed" }

/**
 * Confirmation rules for `gm send`, as a pure decision: an empty text is never sent;
 * `--dry-run` always wins and sends nothing; anything else needs `--yes`.
 */
export const decideSend = (r: SendRequest): SendDecision =>
  r.text.trim() === ""
    ? { _tag: "Empty" }
    : r.dryRun
      ? { _tag: "DryRun" }
      : r.yes
        ? { _tag: "Proceed" }
        : { _tag: "NeedYes" }

/**
 * Messages are sent as a single line (a newline in the compose box could submit early): line
 * breaks become spaces and control characters — C0, C1 and Unicode format characters (via
 * `stripControl`) — are dropped, so what `--dry-run` shows is exactly what is typed.
 */
export const cleanOutgoing = (text: string): string =>
  stripControl(text)
    .replace(/\s*[\r\n]+\s*/g, " ")
    .trim()

/**
 * A phone number in international format: `+` and 7-15 digits. Spaces, dashes, dots and
 * parentheses are tolerated and removed; anything else (names, local numbers without a country
 * code) is rejected, so a typo can never turn into a search for some contact.
 */
export const normalizePhone = (input: string): string | undefined => {
  const compact = input.replace(/[\s\-.()]/g, "")
  return /^\+[1-9]\d{6,14}$/.test(compact) ? compact : undefined
}

/** What a send to a new chat would do (the text is JSON-quoted, see `describeSend`). */
export const describeNewChat = (number: string, text: string, contactName?: string): string =>
  `message ${JSON.stringify(text)} to NEW chat with ${number}` +
  (contactName === undefined ? "" : ` (${JSON.stringify(contactName)} from your address book)`)

/** What a send would do; the text is JSON-quoted so the line cannot be forged or truncated. */
export const describeSend = (conversation: { name: string; id: string }, text: string): string =>
  `message ${JSON.stringify(text)} to ${JSON.stringify(conversation.name)} (${conversation.id})`
