import type { Conversation, Message, SearchHit } from "./Domain.js"

/**
 * Plaintext output stays one line per entry (line breaks/tabs are escaped, see `oneLine`), so
 * message content cannot forge extra output lines; `--json` and exports keep the raw text.
 */

const pad = (s: string, width: number): string =>
  s.length >= width ? `${s.slice(0, Math.max(0, width - 1))}…` : s.padEnd(width)

/** Escape line breaks and tabs as `\n`/`\t`/`\r` so one entry stays one output line. */
const oneLine = (text: string): string => text.replace(/\t/g, "\\t").replace(/\r?\n/g, "\\n")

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
      (m) => `${m.time} ${m.direction === "outgoing" ? "→" : "←"} ${m.sender}: ${oneLine(m.text)}`,
    )
    .join("\n")

export const formatHits = (items: ReadonlyArray<SearchHit>): string =>
  items
    .map(
      (h) =>
        `${h.conversationId.padEnd(12)} ${pad(h.conversationName, 24)} ${h.timestamp}  ${oneLine(h.snippet)}`,
    )
    .join("\n")

export const toJson = (value: unknown): string => JSON.stringify(value, null, 2)
