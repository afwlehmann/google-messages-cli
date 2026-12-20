import type { Conversation, Message } from "./Domain.js"

export interface ArchivedMessage {
  /** 0 = newest message of the conversation. */
  readonly index: number
  readonly direction: "incoming" | "outgoing"
  readonly sender: string
  readonly text: string
  readonly time: string
}

export interface ArchivedConversation {
  readonly id: string
  readonly name: string
  readonly timestamp: string
  readonly unread: boolean
  readonly messages: ReadonlyArray<ArchivedMessage>
}

export interface Archive {
  readonly format: "google-messages-export"
  readonly version: 1
  /** ISO timestamp, passed in by the caller (this module never reads the clock). */
  readonly exportedAt: string
  readonly conversations: ReadonlyArray<ArchivedConversation>
}

export interface ConversationExport {
  readonly conversation: Conversation
  readonly messages: ReadonlyArray<Message>
}

/** Plain-data archive of the given conversations; messages stay oldest first. */
export const buildArchive = (
  exportedAt: string,
  items: ReadonlyArray<ConversationExport>,
): Archive => ({
  format: "google-messages-export",
  version: 1,
  exportedAt,
  conversations: items.map(({ conversation: c, messages }) => ({
    id: c.id,
    name: c.name,
    timestamp: c.timestamp,
    unread: c.unread,
    messages: messages.map((m) => ({
      index: m.index,
      direction: m.direction,
      sender: m.sender,
      text: m.text,
      time: m.time,
    })),
  })),
})

export const archiveJson = (archive: Archive): string => `${JSON.stringify(archive, null, 2)}\n`

/** `gm-export-2026-12-20T12-30-00Z.json`: sortable and valid on every file system. */
export const defaultArchiveName = (exportedAt: string): string =>
  `gm-export-${exportedAt.replace(/\.\d+Z$/, "Z").replace(/:/g, "-")}.json`
