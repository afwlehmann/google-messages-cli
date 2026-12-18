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
  /** Present while the QR pairing screen is shown. */
  qrCode: "mw-qr-code, mw-authentication-container",
  conversationItem: "mws-conversation-list-item",
  conversationLink: "a[href*='/web/conversations/']",
  conversationName: "h3.name, .name",
  conversationSnippet: "mws-conversation-snippet, .snippet-text",
  conversationTimestamp: "mws-relative-timestamp, .timestamp",
  conversationUnread: ".unread, [data-e2e-is-unread='true']",
  messageRow: "mws-message-wrapper",
  messageOutgoingClass: "outgoing",
  messageText: "mws-text-message-part, .text-msg-content",
  messageSender: ".sender-name, [data-e2e-sender-name]",
  messageTime: "mws-relative-timestamp, .timestamp",
  messageScroller: "mws-bottom-anchored, .content-container",
  searchButton: "button[aria-label*='Search' i]",
  searchInput: "mws-search-box input, input[aria-label*='Search' i]",
  searchResult: "mws-conversation-list-item, mws-search-result-item",
  /** Per-conversation "more options" menu opener (hover/focus on a list item). */
  conversationMenuButton: "button[aria-label*='options' i]",
  menuDelete: "[role='menu'] [role='menuitem']:has-text('Delete')",
  confirmDelete: "mws-dialog button:has-text('Delete'), [role='dialog'] button:has-text('Delete')",
} as const

export type SelectorName = keyof typeof selectors
