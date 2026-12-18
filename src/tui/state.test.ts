import { describe, expect, it } from "vitest"
import { Conversation } from "../Domain.js"
import { initialState, key, update, type Action, type State } from "./state.js"

const conv = (id: string, name: string) =>
  new Conversation({ id, name, snippet: "", timestamp: "", unread: false })

const loaded: State = update(initialState, {
  _tag: "ConversationsLoaded",
  items: [conv("1", "A"), conv("2", "B"), conv("3", "C")],
})[0]

const press = (s: State, ...inputs: ReadonlyArray<string>): State =>
  inputs.reduce<State>(
    (acc, input) => update(acc, { _tag: "Key", key: key({ input }), pageSize: 10 } as Action)[0],
    s,
  )

describe("tui reducer", () => {
  it("moves with j/k and clamps", () => {
    expect(press(loaded, "j", "j", "j", "j").listCursor).toBe(2)
    expect(press(loaded, "k").listCursor).toBe(0)
  })

  it("jumps with G and gg", () => {
    expect(press(loaded, "G").listCursor).toBe(2)
    expect(press(loaded, "G", "g", "g").listCursor).toBe(0)
  })

  it("opens a conversation and requests its messages", () => {
    const [s, cmds] = update(press(loaded, "j"), {
      _tag: "Key",
      key: key({ input: "l" }),
      pageSize: 10,
    })
    expect(s.pane).toBe("messages")
    expect(cmds).toEqual([{ _tag: "LoadMessages", conversation: conv("2", "B") }])
  })

  it("requires confirmation for dd", () => {
    const asked = press(loaded, "d", "d")
    expect(asked.mode).toBe("confirm-delete")
    const [after, cmds] = update(asked, { _tag: "Key", key: key({ input: "n" }), pageSize: 10 })
    expect(after.mode).toBe("normal")
    expect(cmds).toEqual([])
    const [, confirmed] = update(asked, { _tag: "Key", key: key({ input: "y" }), pageSize: 10 })
    expect(confirmed).toEqual([{ _tag: "DeleteConversation", conversation: conv("1", "A") }])
  })

  it("runs a search from / mode", () => {
    const typing = press(loaded, "/", "h", "i")
    expect(typing.mode).toBe("search")
    const [, cmds] = update(typing, { _tag: "Key", key: key({ return: true }), pageSize: 10 })
    expect(cmds).toEqual([{ _tag: "Find", query: "hi" }])
  })

  it("quits with :q", () => {
    const [, cmds] = update(press(loaded, ":", "q"), {
      _tag: "Key",
      key: key({ return: true }),
      pageSize: 10,
    })
    expect(cmds).toEqual([{ _tag: "Quit" }])
  })
})
