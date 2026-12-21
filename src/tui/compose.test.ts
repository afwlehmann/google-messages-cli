import { describe, expect, it } from "vitest"
import { Conversation, Message } from "../Domain.js"
import { initialState, key, update, type Action, type Cmd, type State } from "./state.js"

const conv = (id: string, name: string) =>
  new Conversation({ id, name, snippet: "", timestamp: "", unread: false })

const loaded: State = update(initialState, {
  _tag: "ConversationsLoaded",
  items: [conv("1", "A"), conv("2", "B"), conv("3", "C")],
})[0]

const step = (
  s: State,
  k: Partial<Parameters<typeof key>[0]>,
): readonly [State, ReadonlyArray<Cmd>] =>
  update(s, { _tag: "Key", key: key(k), pageSize: 10 } as Action)

const type = (s: State, text: string): State =>
  [...text].reduce<State>((acc, input) => step(acc, { input })[0], s)

describe("reply (R)", () => {
  it("never sends before the exact text was shown and y was pressed", () => {
    const composing = type(step(loaded, { input: "j" })[0], "R")
    expect(composing.mode).toBe("compose")
    const typed = type(composing, "Hallo Welt")
    const [review, afterEnter] = step(typed, { return: true })
    expect(afterEnter).toEqual([])
    expect(review.mode).toBe("confirm-send")
    expect(review.status).toContain('"Hallo Welt"')
    expect(review.status).toContain('"B"')
    const [, cmds] = step(review, { input: "y" })
    expect(cmds).toEqual([
      { _tag: "Send", conversation: conv("2", "B"), text: "Hallo Welt", reload: "conversations" },
    ])
  })

  it("anything but y cancels without sending", () => {
    const review = step(type(type(loaded, "R"), "hi"), { return: true })[0]
    for (const input of ["n", "", " ", "Y"]) {
      const [s, cmds] = step(review, { input })
      expect(cmds).toEqual([])
      expect(s.mode).toBe("normal")
      expect(s.input).toBe("")
    }
  })

  it("Escape while typing drops the draft", () => {
    const [s, cmds] = step(type(type(loaded, "R"), "draft"), { escape: true })
    expect(cmds).toEqual([])
    expect(s).toMatchObject({ mode: "normal", input: "" })
  })

  it("does not send an empty or whitespace-only text", () => {
    const [s, cmds] = step(type(type(loaded, "R"), "   "), { return: true })
    expect(cmds).toEqual([])
    expect(s.mode).toBe("normal")
  })

  it("reloads the open thread (not the list) after sending from the messages pane", () => {
    // opening starts a load; wait for it, otherwise the busy guard (rightly) refuses the send
    const open = update(step(loaded, { input: "l" })[0], {
      _tag: "MessagesLoaded",
      items: [new Message({ index: 0, direction: "incoming", sender: "x", text: "hi", time: "t" })],
    })[0]
    const review = step(type(type(open, "R"), "ok"), { return: true })[0]
    const [, cmds] = step(review, { input: "y" })
    expect(cmds).toEqual([
      { _tag: "Send", conversation: conv("1", "A"), text: "ok", reload: conv("1", "A") },
    ])
  })

  it("turns line breaks and control characters in the draft into a clean single line", () => {
    const review = step(type(type(loaded, "R"), "a\u0007b"), { return: true })[0]
    expect(review.input).toBe("ab")
  })

  it("is refused while another operation runs", () => {
    const busy: State = { ...loaded, loading: true }
    const review: State = { ...busy, mode: "confirm-send", input: "hi" }
    const [s, cmds] = step(review, { input: "y" })
    expect(cmds).toEqual([])
    expect(s.status).toMatch(/Busy/)
  })
})

describe("new chat (i)", () => {
  const withNumber = (number: string): State =>
    step(type(type(loaded, "i"), number), { return: true })[0]

  it("only accepts an international phone number, never a name", () => {
    for (const bad of ["Alice", "0170 1234567", "+49"]) {
      const s = withNumber(bad)
      expect(s.mode, bad).toBe("normal")
      expect(s.newTo, bad).toBeUndefined()
      expect(s.status).toMatch(/phone number/)
    }
  })

  it("asks for the text, shows number and text, and sends only after y", () => {
    const composing = withNumber("+49 170 1234567")
    expect(composing).toMatchObject({ mode: "compose", newTo: "+491701234567" })
    const [review, afterEnter] = step(type(composing, "Hallo"), { return: true })
    expect(afterEnter).toEqual([])
    expect(review.status).toContain('"Hallo"')
    expect(review.status).toContain("+491701234567")
    const [after, cmds] = step(review, { input: "y" })
    expect(cmds).toEqual([{ _tag: "SendNew", number: "+491701234567", text: "Hallo" }])
    expect(after.newTo).toBeUndefined()
  })

  it("forgets the number when cancelled at any step", () => {
    expect(step(withNumber("+491701234567"), { escape: true })[0].newTo).toBeUndefined()
    const review = step(type(withNumber("+491701234567"), "x"), { return: true })[0]
    const [cancelled, cmds] = step(review, { input: "n" })
    expect(cmds).toEqual([])
    expect(cancelled.newTo).toBeUndefined()
  })

  it("a later R reply goes to the conversation, not to the old number", () => {
    const afterCancel = step(withNumber("+491701234567"), { escape: true })[0]
    const review = step(type(type(afterCancel, "R"), "ok"), { return: true })[0]
    const [, cmds] = step(review, { input: "y" })
    expect(cmds).toMatchObject([{ _tag: "Send", conversation: conv("1", "A") }])
  })
})

describe("export (e / E)", () => {
  it("exports the conversation under the cursor, or the marked ones", () => {
    expect(step(step(loaded, { input: "j" })[0], { input: "e" })[1]).toEqual([
      { _tag: "Export", conversations: [conv("2", "B")] },
    ])
    const marked = step(step(step(loaded, { input: " " })[0], { input: "j" })[0], { input: " " })[0]
    // space marks A and moves to B; j moves to C; space marks C
    expect(step(marked, { input: "e" })[1]).toEqual([
      { _tag: "Export", conversations: [conv("1", "A"), conv("3", "C")] },
    ])
  })

  it("E exports every listed conversation", () => {
    expect(step(loaded, { input: "E" })[1]).toEqual([
      { _tag: "Export", conversations: loaded.conversations },
    ])
  })

  it("exports nothing from an empty list", () => {
    const [s, cmds] = step(initialState, { input: "e" })
    expect(cmds).toEqual([])
    expect(s.status).toBe("Nothing to export")
  })

  it("reports the result without reloading", () => {
    const [s, cmds] = update(
      { ...loaded, loading: true },
      { _tag: "Exported", path: "/tmp/x.json", conversations: 2, messages: 5 },
    )
    expect(cmds).toEqual([])
    expect(s.loading).toBe(false)
    expect(s.status).toBe("Exported 2 conversations (5 messages) to /tmp/x.json")
  })
})
