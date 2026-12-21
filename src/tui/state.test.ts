import { describe, expect, it } from "vitest"
import { Conversation, Message } from "../Domain.js"
import { fingerprint } from "../Parse.js"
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
    expect(confirmed).toEqual([{ _tag: "DeleteConversations", conversations: [conv("1", "A")] }])
  })

  describe("sorting (mutt style o / O)", () => {
    const unsorted: State = update(initialState, {
      _tag: "ConversationsLoaded",
      items: [conv("1", "Carol"), conv("2", "alice"), conv("3", "Bob")],
    })[0]
    const names = (s: State) => s.conversations.map((c) => c.name)

    it("sorts by name with `on` and reverses with `On`", () => {
      expect(names(press(unsorted, "o", "n"))).toEqual(["alice", "Bob", "Carol"])
      expect(names(press(unsorted, "O", "n"))).toEqual(["Carol", "Bob", "alice"])
    })

    it("`od` is the web client's order, `Od` the reverse", () => {
      expect(names(press(unsorted, "o", "n", "o", "d"))).toEqual(["Carol", "alice", "Bob"])
      expect(names(press(unsorted, "O", "d"))).toEqual(["Bob", "alice", "Carol"])
    })

    it("keeps the cursor on the same conversation", () => {
      const s = press(unsorted, "j", "o", "n") // cursor on "alice"
      expect(s.conversations[s.listCursor]?.name).toBe("alice")
    })

    it("keeps the chosen order when the list reloads, and cancels on other keys", () => {
      const sorted = press(unsorted, "o", "n")
      const reloaded = update(sorted, {
        _tag: "ConversationsLoaded",
        items: [conv("9", "Zed"), conv("8", "Amy")],
      })[0]
      expect(names(reloaded)).toEqual(["Amy", "Zed"])
      expect(press(unsorted, "o", "x").sort).toEqual(unsorted.sort)
    })
  })

  describe("multi-select", () => {
    const y = { _tag: "Key", key: key({ input: "y" }), pageSize: 10 } as const

    it("marks with Space (moving down) and unmarks again", () => {
      expect(press(loaded, " ", " ").marked).toEqual(["1", "2"])
      expect(press(loaded, " ", "k", " ").marked).toEqual([])
    })

    it("deletes all marked conversations in list order after one confirmation", () => {
      const asked = press(loaded, " ", "j", " ", "g", "g", "d", "d")
      expect(asked.status).toBe("Delete 2 conversations? (y/N)")
      const [after, cmds] = update(asked, y)
      expect(cmds).toEqual([
        { _tag: "DeleteConversations", conversations: [conv("1", "A"), conv("3", "C")] },
      ])
      expect(after.marked).toEqual([])
    })

    it("flags conversations as deleting and refuses to open them until the batch ends", () => {
      const asked = press(loaded, " ", "j", " ", "g", "g", "d", "d")
      const [running] = update(asked, y)
      expect(running.deleting).toEqual(["1", "3"])
      // even when no operation is running, a conversation being deleted is not openable
      const opened = press({ ...running, loading: false }, "l")
      expect(opened.pane).toBe("list")
      expect(opened.status).toContain("being deleted")
      const [done] = update(running, {
        _tag: "Deleted",
        what: "2 conversations",
        reload: "conversations",
      })
      expect(done.deleting).toEqual([])
      const [failed] = update(running, { _tag: "Failed", message: "x", reload: "conversations" })
      expect(failed.deleting).toEqual([])
      const [failedNoReload] = update(running, { _tag: "Failed", message: "x" })
      expect(failedNoReload.deleting).toEqual([])
    })

    it("returns to the list and refreshes when the open thread turns out empty", () => {
      const inMessages = update(
        update(loaded, { _tag: "Key", key: key({ input: "l" }), pageSize: 10 })[0],
        { _tag: "MessagesLoaded", items: [] },
      )
      expect(inMessages[0].pane).toBe("list")
      expect(inMessages[1]).toEqual([{ _tag: "LoadConversations" }])
    })

    it("shows an empty list after the last conversation is gone", () => {
      const [s] = update(loaded, { _tag: "ConversationsLoaded", items: [] })
      expect(s).toMatchObject({ conversations: [], listCursor: 0, loading: false })
      expect(press(s, "l").pane).toBe("list")
      expect(press(s, "d", "d").mode).toBe("normal")
    })

    it("Esc clears marks before leaving the pane", () => {
      const s = update(press(loaded, " "), {
        _tag: "Key",
        key: key({ escape: true }),
        pageSize: 10,
      })[0]
      expect(s.marked).toEqual([])
    })

    it("deletes marked messages oldest first, each bound to its text", () => {
      const msg = (index: number, text: string) =>
        new Message({ index, direction: "incoming", sender: "x", text, time: "t" })
      const inMessages = update(
        update(loaded, { _tag: "Key", key: key({ input: "l" }), pageSize: 10 })[0],
        { _tag: "MessagesLoaded", items: [msg(2, "old"), msg(1, "mid"), msg(0, "new")] },
      )[0]
      // cursor starts on the newest message (index 0); mark it and the middle one
      const s = press(inMessages, " ", "k", " ", "d", "d")
      expect(s.status).toBe("Delete 2 messages? (y/N)")
      const [, cmds] = update(s, y)
      expect(cmds).toEqual([
        {
          _tag: "DeleteMessages",
          conversation: conv("1", "A"),
          targets: [
            { index: 1, expect: fingerprint("mid") },
            { index: 0, expect: fingerprint("new") },
          ],
        },
      ])
    })
  })

  describe("one operation at a time", () => {
    const busy: State = { ...loaded, loading: true }

    it("refuses to start another operation while one is running", () => {
      const [s, cmds] = update(press(busy, "d", "d"), {
        _tag: "Key",
        key: key({ input: "y" }),
        pageSize: 10,
      })
      expect(cmds).toEqual([])
      expect(s.status).toMatch(/Busy/)
      expect(update(busy, { _tag: "Key", key: key({ input: "r" }), pageSize: 10 })[1]).toEqual([])
    })

    it("still allows moving and quitting", () => {
      expect(press(busy, "j").listCursor).toBe(1)
      expect(update(busy, { _tag: "Key", key: key({ input: "q" }), pageSize: 10 })[1]).toEqual([
        { _tag: "Quit" },
      ])
    })

    it("re-reads the open conversation after deleting messages, keeping the list visible", () => {
      const open = conv("1", "A")
      const m = new Message({ index: 0, direction: "incoming", sender: "x", text: "t", time: "t" })
      const [s, cmds] = update(
        { ...busy, messages: [m] },
        { _tag: "Deleted", what: "1 message", reload: open },
      )
      expect(cmds).toEqual([{ _tag: "LoadMessages", conversation: open }])
      expect(s.messages).toEqual([m])
    })

    it("empties the thread and re-reads the list after deleting conversations", () => {
      const [s, cmds] = update(busy, {
        _tag: "Deleted",
        what: "1 conversation",
        reload: "conversations",
      })
      expect(cmds).toEqual([{ _tag: "LoadConversations" }])
      expect(s.messages).toEqual([])
    })

    it("refreshes after a partly failed batch", () => {
      const [s, cmds] = update(busy, {
        _tag: "Failed",
        message: "boom",
        reload: "conversations",
      })
      expect(cmds).toEqual([{ _tag: "LoadConversations" }])
      expect(s.loading).toBe(true)
    })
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
