import type { Conversation, Message, SearchHit } from "./Domain.js"

const pad = (s: string, width: number): string =>
  s.length >= width ? `${s.slice(0, Math.max(0, width - 1))}…` : s.padEnd(width)

export const formatConversations = (items: ReadonlyArray<Conversation>): string =>
  items
    .map(
      (c) =>
        `${c.unread ? "*" : " "} ${c.id.padEnd(12)} ${pad(c.name, 24)} ${pad(c.timestamp, 10)} ${c.snippet}`,
    )
    .join("\n")

export const formatMessages = (items: ReadonlyArray<Message>): string =>
  items
    .map(
      (m) =>
        `[${m.index}] ${m.time} ${m.direction === "outgoing" ? "→" : "←"} ${m.sender}: ${m.text}`,
    )
    .join("\n")

export const formatHits = (items: ReadonlyArray<SearchHit>): string =>
  items
    .map(
      (h) =>
        `${h.conversationId.padEnd(12)} ${pad(h.conversationName, 24)} ${h.timestamp}  ${h.snippet}`,
    )
    .join("\n")

export const toJson = (value: unknown): string => JSON.stringify(value, null, 2)
