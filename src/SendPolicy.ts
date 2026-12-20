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
 * breaks become spaces and control characters are dropped, so what `--dry-run` shows is exactly
 * what is typed.
 */
export const cleanOutgoing = (text: string): string =>
  text
    .replace(/\s*[\r\n]+\s*/g, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()

/** What a send would do; the text is JSON-quoted so the line cannot be forged or truncated. */
export const describeSend = (conversation: { name: string; id: string }, text: string): string =>
  `message ${JSON.stringify(text)} to ${JSON.stringify(conversation.name)} (${conversation.id})`
