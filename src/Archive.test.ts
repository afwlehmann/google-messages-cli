import { describe, expect, it } from "vitest"
import { archiveJson, buildArchive, defaultArchiveName } from "./Archive.js"
import { Conversation, Message } from "./Domain.js"

const alice = new Conversation({
  id: "c1",
  name: "Alice",
  snippet: "must not be exported",
  timestamp: "Fri",
  unread: true,
})
const hello = new Message({
  index: 0,
  direction: "incoming",
  sender: "Alice",
  text: "Hallo",
  time: "09:00",
})

describe("buildArchive", () => {
  const archive = buildArchive("2026-12-20T12:30:00.000Z", [
    { conversation: alice, messages: [hello] },
    { conversation: alice, messages: [] },
  ])

  it("is versioned and carries the export time it was given", () => {
    expect(archive).toMatchObject({
      format: "google-messages-export",
      version: 1,
      exportedAt: "2026-12-20T12:30:00.000Z",
    })
  })

  it("keeps conversation fields and messages, and drops the list snippet", () => {
    expect(archive.conversations[0]).toEqual({
      id: "c1",
      name: "Alice",
      timestamp: "Fri",
      unread: true,
      messages: [
        { index: 0, direction: "incoming", sender: "Alice", text: "Hallo", time: "09:00" },
      ],
    })
    expect(archive.conversations[1]?.messages).toEqual([])
  })

  it("serialises to JSON that round-trips and ends with a newline", () => {
    const text = archiveJson(archive)
    expect(text.endsWith("\n")).toBe(true)
    expect(JSON.parse(text)).toEqual(archive)
  })
})

describe("defaultArchiveName", () => {
  it("is sortable and contains no colons", () => {
    expect(defaultArchiveName("2026-12-20T12:30:00.123Z")).toBe(
      "gm-export-2026-12-20T12-30-00Z.json",
    )
  })
})
