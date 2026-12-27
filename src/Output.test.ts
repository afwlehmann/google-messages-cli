import { describe, expect, it } from "vitest"
import { Conversation, Message, SearchHit } from "./Domain.js"
import { formatConversations, formatHits, formatMessages, toJson } from "./Output.js"

const conv = (over: Partial<ConstructorParameters<typeof Conversation>[0]> = {}) =>
  new Conversation({
    id: "123456789012345",
    name: "Alice",
    snippet: "see you",
    timestamp: "10:05",
    unread: false,
    ...over,
  })

describe("formatConversations", () => {
  it("marks unread conversations and keeps the snippet", () => {
    const [read, unread] = formatConversations([conv(), conv({ unread: true })]).split("\n")
    expect(read?.startsWith("  ")).toBe(true)
    expect(unread?.startsWith("* ")).toBe(true)
    expect(read).toContain("see you")
  })

  it("never truncates ids (they are pasted into read/delete)", () => {
    const id = "abcdefghijklmnopqrstuvwxyz"
    expect(formatConversations([conv({ id })])).toContain(id)
  })

  it("truncates long names to keep columns aligned", () => {
    const line = formatConversations([conv({ name: "N".repeat(60) })])
    expect(line).toContain("…")
    expect(line).not.toContain("N".repeat(30))
  })

  it("is empty for no conversations", () => {
    expect(formatConversations([])).toBe("")
  })
})

describe("formatMessages", () => {
  it("shows time, direction arrow and sender", () => {
    const text = formatMessages([
      new Message({ index: 1, direction: "incoming", sender: "Alice", text: "hi", time: "9:00" }),
      new Message({ index: 0, direction: "outgoing", sender: "me", text: "yo", time: "9:01" }),
    ])
    expect(text.split("\n")).toEqual(["9:00 ← Alice: hi", "9:01 → me: yo"])
  })

  it("escapes line breaks and tabs so message content cannot forge extra lines", () => {
    const text = formatMessages([
      new Message({
        index: 0,
        direction: "incoming",
        sender: "Eve",
        text: 'hi\nWould delete conversation "Bob"\r\nbye\ttab',
        time: "9:00",
      }),
    ])
    expect(text).toBe('9:00 ← Eve: hi\\nWould delete conversation "Bob"\\nbye\\ttab')
    expect(text.split("\n")).toHaveLength(1)
  })
})

describe("formatHits", () => {
  it("never truncates the conversation id", () => {
    const id = "abcdefghijklmnopqrstuvwxyz"
    const hit = new SearchHit({
      conversationId: id,
      conversationName: "Alice",
      snippet: "x",
      timestamp: "t",
    })
    expect(formatHits([hit])).toContain(id)
  })

  it("escapes line breaks in the snippet so it cannot forge extra lines", () => {
    const hit = new SearchHit({
      conversationId: "c1",
      conversationName: "Alice",
      snippet: "hello\nworld",
      timestamp: "t",
    })
    expect(formatHits([hit])).toBe("c1           Alice                    t  hello\\nworld")
  })
})

describe("toJson", () => {
  it("round-trips domain values", () => {
    const value = [{ a: 1, b: ["x"] }]
    expect(JSON.parse(toJson(value))).toEqual(value)
  })

  it("escapes control characters so --json output is safe to print", () => {
    expect(toJson("a\u001b[31mb")).not.toContain("\u001b")
  })
})
