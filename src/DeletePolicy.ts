export interface DeleteRequest {
  /** True when a single message (`--message`) is targeted instead of a whole conversation. */
  readonly singleMessage: boolean
  /** Fingerprint from `--expect`, if given. */
  readonly expect: string | undefined
  readonly yes: boolean
  readonly dryRun: boolean
}

export type DeleteDecision =
  | { readonly _tag: "DryRun" }
  | { readonly _tag: "NeedYes" }
  | { readonly _tag: "NeedExpect" }
  | { readonly _tag: "Proceed"; readonly expect: string | undefined }

/**
 * The confirmation rules for `gm delete`, as a pure decision:
 * `--dry-run` always wins and never deletes; anything else needs `--yes`; deleting a single
 * message additionally needs the `--expect` fingerprint printed by the dry-run.
 */
export const decideDelete = (r: DeleteRequest): DeleteDecision => {
  if (r.dryRun) return { _tag: "DryRun" }
  if (!r.yes) return { _tag: "NeedYes" }
  if (r.singleMessage && r.expect === undefined) return { _tag: "NeedExpect" }
  return { _tag: "Proceed", expect: r.expect }
}

export interface TargetConversation {
  readonly id: string
  readonly name: string
}

/**
 * Human-readable description of what a delete would remove. Names and message text come from
 * untrusted remote parties, so they are JSON-quoted and cannot forge the confirmation line.
 */
export const describeTarget = (
  conversation: TargetConversation,
  message: { readonly index: number; readonly text: string } | undefined,
): string =>
  message === undefined
    ? `conversation ${JSON.stringify(conversation.name)} (${conversation.id})`
    : `message #${message.index} ${JSON.stringify(message.text)} in ${JSON.stringify(conversation.name)} (${conversation.id})`

/** Output of `--dry-run`; for a single message it includes the fingerprint to pass back. */
export const dryRunText = (target: string, messageFingerprint: string | undefined): string =>
  messageFingerprint === undefined
    ? `Would delete ${target}`
    : `Would delete ${target}\nre-run with: --yes --expect ${messageFingerprint}`
