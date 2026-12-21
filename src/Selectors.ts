/**
 * Every DOM selector the automation relies on lives here.
 *
 * NOTE: these are best-effort values based on the custom elements used by
 * messages.google.com/web (`mws-*` / `mw-*`). They have NOT been verified against the
 * live site yet — run `gm login --headed`, inspect the DOM and adjust.
 */
export const BASE_URL = "https://messages.google.com/web/conversations"

export const selectors = {
  /** Present once the account is paired and the conversation list is rendered. */
  conversationList: "mws-conversations-list",
  /** Present while an (older) QR pairing screen is shown; Google now mostly requires sign-in. */
  qrCode: "mw-qr-code, mw-authentication-container",
  /** "Use Google Messages for web here?" shown when another tab/browser holds the session. */
  useHereButton: "mws-dialog button:has-text('Use here'), button[aria-label='Use here']",
  /** Google's own error banner (e.g. phone offline); explains why the list never loads. */
  errorBanner: "mw-error-banner",
  conversationItem: "mws-conversation-list-item",
  conversationLink: "a[href*='/web/conversations/']",
  // Verified against the live site (2026-12): rows are `a.list-item` carrying data-e2e-* hooks.
  conversationName: "[data-e2e-conversation-name]",
  conversationSnippet: "[data-e2e-conversation-snippet]",
  conversationTimestamp: "mws-relative-timestamp",
  conversationUnread: "a.list-item[data-e2e-is-unread='true']",
  messageRow: "mws-message-wrapper",
  messageOutgoing: "mws-message-part-content.outgoing",
  messageText: "mws-text-message-part, .text-msg-content",
  messageSender: ".sender-name, [data-e2e-sender-name]",
  messageTime: "mws-relative-timestamp, .timestamp",
  messageScroller: "mws-bottom-anchored, .content-container",
  /** Per-conversation "more options" menu opener (hover/focus on a list item). */
  conversationMenuButton: "button[data-e2e-conversation-list-item-menu]",
  // Verified live (2026-12): menu entries are `button[mat-menu-item]` with data-e2e-* hooks.
  menuDelete: "button[data-e2e-conversation-delete]",
  /** Per-message options button (visible on hover; present in every message row). */
  messageMenuButton: "button[data-e2e-message-action-menu]",
  /** The message options menu's Delete entry (verified live, 2026-12). */
  messageMenuDelete: "button[data-e2e-message-action-delete]",
  confirmDelete: "mat-dialog-container button[data-e2e-action-button-confirm]",
  // Verified live (2026-12, `gm inspect --compose-flow`): a contenteditable div plus a send
  // button that exists twice (inline and floating) and is disabled while the box is empty.
  composeInput: "div[data-e2e-message-input-box]",
  sendButton: "button[data-e2e-send-text-button]:not([disabled])",
  // Verified live (2026-12, `gm inspect --new-chat-flow`): /web/conversations/new has a recipient
  // input; typing a number offers a "send to <number>" button, clicking it adds the recipient and
  // shows the usual compose box in the same page.
  recipientInput: "input[data-e2e-contact-input]",
  sendToButton: "button[data-e2e-send-to-button]",
} as const

export type SelectorName = keyof typeof selectors

/**
 * Where each selector can be checked against a live page (used by `gm doctor`):
 * - `list`: on the conversation list page; `thread`: inside an open conversation;
 * - `optional`: legitimately absent at times (e.g. no unread conversation, no incoming message);
 * - `interactive`: only exists after a click/hover (menus, dialogs, search) or in other states;
 * `list` and `thread` entries are required: zero matches means the web UI changed.
 */
export const selectorScope = {
  conversationList: "list",
  qrCode: "interactive",
  useHereButton: "interactive",
  errorBanner: "optional",
  conversationItem: "list",
  conversationLink: "list",
  conversationName: "list",
  conversationSnippet: "list",
  conversationTimestamp: "list",
  conversationUnread: "optional",
  messageRow: "thread",
  messageOutgoing: "optional",
  messageText: "thread",
  messageSender: "optional",
  messageTime: "thread",
  messageScroller: "thread",
  conversationMenuButton: "interactive",
  menuDelete: "interactive",
  // rendered only while the message is hovered
  messageMenuButton: "interactive",
  messageMenuDelete: "interactive",
  confirmDelete: "interactive",
  composeInput: "thread",
  // only enabled once something has been typed
  sendButton: "interactive",
  // only on /web/conversations/new
  recipientInput: "interactive",
  sendToButton: "interactive",
} as const satisfies Record<SelectorName, "list" | "thread" | "optional" | "interactive">

export type SelectorScope = (typeof selectorScope)[SelectorName]
