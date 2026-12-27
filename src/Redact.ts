/**
 * Redaction of Google UI label text (aria-labels, menu entries, placeholders) for `gm inspect`
 * and the probe flows. Labels may embed personal data ("More options for Alice", or a bare
 * contact name), so only the first word survives when it is a known UI action word; anything
 * else is replaced with a placeholder, so no name or message text can leak into pasted output.
 */

/** First words of Google Messages UI labels that are safe to show: action and section words. */
export const UI_ACTION_WORDS: ReadonlyArray<string> = [
  "more",
  "options",
  "menu",
  "search",
  "close",
  "delete",
  "remove",
  "archive",
  "unarchive",
  "block",
  "unblock",
  "report",
  "reply",
  "forward",
  "copy",
  "star",
  "details",
  "view",
  "open",
  "use",
  "send",
  "new",
  "start",
  "type",
  "message",
  "conversation",
  "conversations",
  "chat",
  "chats",
  "notifications",
  "settings",
  "help",
  "feedback",
  "archived",
  "blocked",
  "selected",
  "unread",
  "read",
  "edit",
  "add",
  "share",
  "download",
  "call",
  "calling",
  "dial",
  "dismiss",
  "cancel",
  "confirm",
  "back",
  "next",
  "previous",
  "mark",
  "pin",
  "unpin",
  "mute",
  "unmute",
  "emoji",
  "attach",
  "attachment",
  "camera",
  "microphone",
  "gallery",
  "selfie",
  "profile",
  "account",
  "sign",
  "pair",
  "connect",
  "refresh",
  "loading",
  "expand",
  "collapse",
  "toggle",
  "scroll",
  "zoom",
  "crop",
  "rotate",
]

const words = new Set(UI_ACTION_WORDS.map((w) => w.toLowerCase()))

/**
 * First word if it is a known UI action word (plus `…` when more text followed), else a
 * placeholder. Empty labels stay empty; a label that is (or starts with) a name shows `…`.
 */
export const redactUiLabel = (label: string): string => {
  const trimmed = label.trim()
  if (trimmed === "") return ""
  const parts = trimmed.split(/\s+/)
  const first = parts[0] ?? ""
  if (first === "" || !words.has(first.toLowerCase())) return "…"
  return parts.length === 1 ? first : `${first} …`
}
