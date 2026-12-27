import { describe, expect, it } from "vitest"
import {
  cleanText,
  conversationIdFromHref,
  fingerprint,
  stripControl,
  matchConversation,
  removedExactlyOne,
  toConversation,
  toMessage,
  uniqueById,
} from "./Parse.js"

const raw = (href: string, name: string) => ({
  href,
  name,
  snippet: "  hi\n there ",
  timestamp: "10:05",
  unread: false,
})

describe("Parse", () => {
  it("extracts the conversation id from a href", () => {
    expect(conversationIdFromHref("/web/conversations/42?x=1")).toBe("42")
    expect(conversationIdFromHref("/somewhere/else")).toBe("")
  })

  it("normalises whitespace in conversations", () => {
    const c = toConversation(raw("/web/conversations/7", "  Alice \n"))
    expect(c.id).toBe("7")
    expect(c.name).toBe("Alice")
    expect(c.snippet).toBe("hi there")
  })

  it("drops id-less and duplicate conversations", () => {
    const items = [
      toConversation(raw("/web/conversations/1", "A")),
      toConversation(raw("/web/conversations/1", "A again")),
      toConversation(raw("/nope", "B")),
    ]
    expect(uniqueById(items).map((c) => c.name)).toEqual(["A"])
  })

  it("matches by id, then exact name, then unique substring", () => {
    const items = ["Alice", "Alice Cooper", "Bob"].map((n, i) =>
      toConversation(raw(`/web/conversations/${i + 1}`, n)),
    )
    const found = (q: string, exactOnly = false) => {
      const m = matchConversation(q, items, exactOnly)
      return m._tag === "Found" ? m.conversation.name : m._tag
    }
    expect(found("2")).toBe("Alice Cooper")
    expect(found("alice")).toBe("Alice")
    expect(found("coop")).toBe("Alice Cooper")
    expect(found("zed")).toBe("NoMatch")
  })

  it("never resolves ambiguous, partial or empty queries for exact-only lookups", () => {
    const items = ["Malik", "Alan"].map((n, i) =>
      toConversation(raw(`/web/conversations/${i + 1}`, n)),
    )
    expect(matchConversation("al", items, false)._tag).toBe("Ambiguous")
    expect(matchConversation("al", items, true)._tag).toBe("NoMatch")
    expect(matchConversation("  ", items, false)._tag).toBe("NoMatch")
  })

  it("only accepts safe characters in conversation ids", () => {
    expect(conversationIdFromHref("/web/conversations/a'b")).toBe("")
    expect(conversationIdFromHref("/web/conversations/abc-1_2/")).toBe("abc-1_2")
  })

  it("indexes messages from the newest (0 = newest)", () => {
    const rows = ["a", "b", "c"].map((text) => ({ outgoing: false, sender: "x", text, time: "t" }))
    const mapped = rows.map(toMessage(rows.length))
    expect(mapped.map((m) => [m.text, m.index])).toEqual([
      ["a", 2],
      ["b", 1],
      ["c", 0],
    ])
    expect(mapped[0]?.direction).toBe("incoming")
  })

  it("recognises a delete that removed exactly the target row", () => {
    const before = ["a", "b", "c", "d"]
    expect(removedExactlyOne(before, ["a", "c", "d"], 1)).toBe(true)
    // lazy-loaded older rows on top and a new message at the bottom are fine
    expect(removedExactlyOne(before, ["x", "y", "a", "c", "d", "z"], 1)).toBe(true)
  })

  it("rejects deletes that removed the wrong row, extra rows, or nothing", () => {
    const before = ["a", "b", "c", "d"]
    expect(removedExactlyOne(before, ["a", "b", "d"], 1)).toBe(false) // wrong row gone
    expect(removedExactlyOne(before, ["a", "d"], 1)).toBe(false) // an extra row gone
    expect(removedExactlyOne(before, before, 1)).toBe(false) // nothing removed
    expect(removedExactlyOne(before, ["c", "a", "d"], 1)).toBe(false) // survivors reordered
  })

  it("strips terminal control characters but keeps newlines and tabs", () => {
    expect(stripControl("a\u001b]52;c;Zm9v\u0007b\n\tc\u009bd")).toBe("a]52;c;Zm9vb\n\tcd")
  })

  it("strips Unicode format characters but keeps newlines, tabs and normal text", () => {
    // bidi overrides/isolates, zero-width space, BOM, soft hyphen
    expect(stripControl("a\u202Eb\u2066c\u2067d\u2068e\u2069f\u200Bg\uFEFFh\u00ADi")).toBe(
      "abcdefghi",
    )
    expect(stripControl("x\n\ty")).toBe("x\n\ty")
  })

  it("fingerprints the normalised text with 16 hex chars (64-bit)", () => {
    expect(fingerprint("  hello\u001b ")).toBe(fingerprint("hello"))
    expect(fingerprint("hello")).not.toBe(fingerprint("hellp"))
    expect(fingerprint("hello")).toMatch(/^[0-9a-f]{16}$/)
    expect(cleanText(" x\u0000 ")).toBe("x")
  })
})
