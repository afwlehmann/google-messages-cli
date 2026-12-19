import type { Conversation, Message } from "../Domain.js"
import { fingerprint } from "../Parse.js"
import { defaultSort, describeSort, sortConversations, type Sort } from "./sort.js"

export type Pane = "list" | "messages"
export type Mode = "normal" | "search" | "command" | "confirm-delete" | "help"

export interface State {
  /** What the list pane shows: `source` in the current `sort` order. */
  readonly conversations: ReadonlyArray<Conversation>
  /** Conversations in the order the web client returned them (newest activity first). */
  readonly source: ReadonlyArray<Conversation>
  readonly sort: Sort
  readonly messages: ReadonlyArray<Message>
  readonly listCursor: number
  readonly messageCursor: number
  readonly pane: Pane
  readonly mode: Mode
  /** Text typed in search (`/`) or command (`:`) mode. */
  readonly input: string
  /** First key of a pending two-key sequence (`g`, `d`, `o`/`O` = sort, mutt style), if any. */
  readonly pending: "g" | "d" | "o" | "O" | undefined
  readonly status: string
  readonly loading: boolean
  /** Multi-select: conversation ids (list pane) or message indexes (messages pane), as strings. */
  readonly marked: ReadonlyArray<string>
}

export const initialState: State = {
  conversations: [],
  source: [],
  sort: defaultSort,
  messages: [],
  listCursor: 0,
  messageCursor: 0,
  pane: "list",
  mode: "normal",
  input: "",
  pending: undefined,
  status: "Loading conversations…",
  loading: true,
  marked: [],
}

/** Terminal-library independent key event. */
export interface Key {
  readonly input: string
  readonly ctrl: boolean
  readonly escape: boolean
  readonly return: boolean
  readonly tab: boolean
  readonly backspace: boolean
  readonly up: boolean
  readonly down: boolean
  readonly left: boolean
  readonly right: boolean
}

export const key = (partial: Partial<Key>): Key => ({
  input: "",
  ctrl: false,
  escape: false,
  return: false,
  tab: false,
  backspace: false,
  up: false,
  down: false,
  left: false,
  right: false,
  ...partial,
})

/** Side effects requested by `update`; interpreted by the Ink shell. */
export type Cmd =
  | { readonly _tag: "LoadConversations" }
  | { readonly _tag: "LoadMessages"; readonly conversation: Conversation }
  | { readonly _tag: "Find"; readonly query: string }
  /** Deleted one after the other; the batch stops at the first failure. */
  | { readonly _tag: "DeleteConversations"; readonly conversations: ReadonlyArray<Conversation> }
  | {
      readonly _tag: "DeleteMessages"
      readonly conversation: Conversation
      /** Oldest first (highest index first), so deleting one never shifts a later target. */
      readonly targets: ReadonlyArray<{
        readonly index: number
        /** Fingerprint of the text the user saw; the delete aborts if the row differs. */
        readonly expect: string
      }>
    }
  | { readonly _tag: "Quit" }

export type Action =
  | { readonly _tag: "Key"; readonly key: Key; readonly pageSize: number }
  | { readonly _tag: "ConversationsLoaded"; readonly items: ReadonlyArray<Conversation> }
  | { readonly _tag: "MessagesLoaded"; readonly items: ReadonlyArray<Message> }
  | { readonly _tag: "Deleted"; readonly what: string; readonly reload: Reload }
  | { readonly _tag: "Failed"; readonly message: string; readonly reload?: Reload }

/** What to re-read after a delete: the conversation list, or one open conversation's messages. */
export type Reload = "conversations" | Conversation

const reloadCmd = (reload: Reload): Cmd =>
  reload === "conversations"
    ? { _tag: "LoadConversations" }
    : { _tag: "LoadMessages", conversation: reload }

export type Update = readonly [State, ReadonlyArray<Cmd>]

const clamp = (n: number, length: number): number => Math.max(0, Math.min(n, length - 1))

const currentLength = (s: State): number =>
  s.pane === "list" ? s.conversations.length : s.messages.length

const moveCursor = (s: State, to: number): State =>
  s.pane === "list"
    ? { ...s, listCursor: clamp(to, s.conversations.length), pending: undefined }
    : { ...s, messageCursor: clamp(to, s.messages.length), pending: undefined }

const cursorOf = (s: State): number => (s.pane === "list" ? s.listCursor : s.messageCursor)

const selected = (s: State): Conversation | undefined => s.conversations[s.listCursor]

const open = (s: State): Update => {
  const conversation = selected(s)
  return conversation === undefined
    ? [s, []]
    : [
        {
          ...s,
          pane: "messages",
          messages: [],
          messageCursor: 0,
          pending: undefined,
          marked: [],
          loading: true,
          status: `Loading ${conversation.name}…`,
        },
        [{ _tag: "LoadMessages", conversation }],
      ]
}

const markKey = (s: State): string | undefined =>
  s.pane === "list"
    ? selected(s)?.id
    : s.messages[s.messageCursor] === undefined
      ? undefined
      : String(s.messages[s.messageCursor]?.index)

/** Space: mark/unmark the item under the cursor and move down. */
const toggleMark = (s: State): Update => {
  const k = markKey(s)
  if (k === undefined) return [s, []]
  const marked = s.marked.includes(k) ? s.marked.filter((m) => m !== k) : [...s.marked, k]
  return [
    {
      ...moveCursor(s, cursorOf(s) + 1),
      marked,
      status: marked.length > 0 ? `${marked.length} marked` : "",
    },
    [],
  ]
}

/** What a delete would act on: the marked items, or just the one under the cursor. */
const deleteTargets = (s: State): ReadonlyArray<Conversation | Message> => {
  if (s.pane === "list") {
    const marked = s.conversations.filter((c) => s.marked.includes(c.id))
    const current = selected(s)
    return marked.length > 0 ? marked : current === undefined ? [] : [current]
  }
  const marked = s.messages
    .filter((m) => s.marked.includes(String(m.index)))
    .sort((a, b) => b.index - a.index)
  const current = s.messages[s.messageCursor]
  return marked.length > 0 ? marked : current === undefined ? [] : [current]
}

const askDelete = (s: State): Update => {
  const targets = deleteTargets(s)
  const first = targets[0]
  if (first === undefined) return [{ ...s, pending: undefined }, []]
  const label =
    targets.length > 1
      ? `${targets.length} ${s.pane === "list" ? "conversations" : "messages"}`
      : "name" in first
        ? first.name
        : `message #${first.index}`
  return [
    { ...s, mode: "confirm-delete", pending: undefined, status: `Delete ${label}? (y/N)` },
    [],
  ]
}

const confirmDelete = (s: State): Update => {
  const conversation = selected(s)
  if (conversation === undefined) return [{ ...s, mode: "normal", status: "" }, []]
  const targets = deleteTargets(s)
  const cmd: Cmd =
    s.pane === "messages"
      ? {
          _tag: "DeleteMessages",
          conversation,
          targets: targets.flatMap((t) =>
            "text" in t ? [{ index: t.index, expect: fingerprint(t.text) }] : [],
          ),
        }
      : {
          _tag: "DeleteConversations",
          conversations: targets.flatMap((t) => ("name" in t ? [t] : [])),
        }
  return [{ ...s, mode: "normal", marked: [], loading: true, status: "Deleting…" }, [cmd]]
}

/** Parse a `:` command line. */
const runCommand = (s: State): Update => {
  const [name = "", ...rest] = s.input.trim().split(/\s+/)
  const base: State = { ...s, mode: "normal", input: "" }
  switch (name) {
    case "q":
    case "quit":
      return [base, [{ _tag: "Quit" }]]
    case "r":
    case "refresh":
      return [{ ...base, loading: true, status: "Refreshing…" }, [{ _tag: "LoadConversations" }]]
    case "find":
      return [
        { ...base, loading: true, status: "Searching…" },
        [{ _tag: "Find", query: rest.join(" ") }],
      ]
    case "delete":
    case "d":
      return askDelete(base)
    default:
      return [{ ...base, status: `Unknown command: ${name}` }, []]
  }
}

const textInput = (s: State, k: Key, submit: (s: State) => Update): Update => {
  if (k.escape) return [{ ...s, mode: "normal", input: "" }, []]
  if (k.return) return submit(s)
  if (k.backspace) return [{ ...s, input: s.input.slice(0, -1) }, []]
  return k.ctrl || k.input === "" ? [s, []] : [{ ...s, input: s.input + k.input }, []]
}

const submitSearch = (s: State): Update =>
  s.input.trim() === ""
    ? [{ ...s, mode: "normal", input: "" }, []]
    : [
        { ...s, mode: "normal", input: "", loading: true, pane: "list", status: "Searching…" },
        [{ _tag: "Find", query: s.input.trim() }],
      ]

/** Second key of mutt-style sorting: `o` + key sorts, `O` + key sorts in reverse. */
const applySort = (s: State, k: Key): Update => {
  const by = k.input === "d" ? "time" : k.input === "n" ? "name" : undefined
  if (by === undefined) return [{ ...s, pending: undefined, status: "Sort cancelled" }, []]
  const sort: Sort = { by, reverse: s.pending === "O" }
  const conversations = sortConversations(s.source, sort)
  const currentId = selected(s)?.id
  const at = conversations.findIndex((c) => c.id === currentId)
  return [
    {
      ...s,
      pending: undefined,
      sort,
      conversations,
      listCursor: at === -1 ? clamp(s.listCursor, conversations.length) : at,
      status: `Sorted: ${describeSort(sort)}`,
    },
    [],
  ]
}

const normalKey = (s: State, k: Key, pageSize: number): Update => {
  if (s.pending === "o" || s.pending === "O") return applySort(s, k)
  const half = Math.max(1, Math.floor(pageSize / 2))
  const cursor = cursorOf(s)
  if (k.ctrl) {
    if (k.input === "d") return [moveCursor(s, cursor + half), []]
    if (k.input === "u") return [moveCursor(s, cursor - half), []]
    return [s, []]
  }
  if (k.down) return [moveCursor(s, cursor + 1), []]
  if (k.up) return [moveCursor(s, cursor - 1), []]
  if (k.tab)
    return [
      { ...s, pane: s.pane === "list" ? "messages" : "list", pending: undefined, marked: [] },
      [],
    ]
  if (k.return) return s.pane === "list" ? open(s) : [s, []]
  if (k.escape)
    return [
      {
        ...s,
        pending: undefined,
        marked: [],
        ...(s.marked.length > 0 ? {} : { pane: "list" as const }),
        status: "",
      },
      [],
    ]
  switch (k.input) {
    case "j":
    case "n":
      return [moveCursor(s, cursor + 1), []]
    case "k":
    case "N":
      return [moveCursor(s, cursor - 1), []]
    case "g":
      return s.pending === "g" ? [moveCursor(s, 0), []] : [{ ...s, pending: "g" }, []]
    case "G":
      return [moveCursor(s, currentLength(s) - 1), []]
    case "l":
      return s.pane === "list" ? open(s) : [s, []]
    case "h":
      return [{ ...s, pane: "list", pending: undefined, marked: [] }, []]
    case " ":
      return toggleMark(s)
    case "o":
    case "O":
      return s.pane === "list"
        ? [
            {
              ...s,
              pending: k.input,
              status: "Sort by: (d)ate (n)ame  ·  O instead of o reverses",
            },
            [],
          ]
        : [{ ...s, status: "Sorting applies to the conversation list" }, []]
    case "d":
      return s.pending === "d" ? askDelete(s) : [{ ...s, pending: "d" }, []]
    case "r":
      return [
        { ...s, pending: undefined, loading: true, status: "Refreshing…" },
        [{ _tag: "LoadConversations" }],
      ]
    case "/":
      return [{ ...s, mode: "search", input: "", pending: undefined }, []]
    case ":":
      return [{ ...s, mode: "command", input: "", pending: undefined }, []]
    case "?":
      return [{ ...s, mode: "help", pending: undefined }, []]
    case "q":
      return [s, [{ _tag: "Quit" }]]
    default:
      return [{ ...s, pending: undefined }, []]
  }
}

const keyUpdate = (s: State, k: Key, pageSize: number): Update => {
  switch (s.mode) {
    case "normal":
      return normalKey(s, k, pageSize)
    case "search":
      return textInput(s, k, submitSearch)
    case "command":
      return textInput(s, k, runCommand)
    case "confirm-delete":
      return k.input === "y"
        ? confirmDelete(s)
        : [{ ...s, mode: "normal", status: "Cancelled" }, []]
    case "help":
      return [{ ...s, mode: "normal" }, []]
  }
}

/** Pure state transition: (state, action) -> (state, effects to run). */
export const update = (s: State, a: Action): Update => {
  switch (a._tag) {
    case "Key": {
      const [next, cmds] = keyUpdate(s, a.key, a.pageSize)
      // One browser operation at a time: while one runs, keys that would start another are
      // refused (moving around and quitting still work).
      return s.loading && cmds.some((c) => c._tag !== "Quit")
        ? [
            {
              ...s,
              mode: "normal",
              input: "",
              pending: undefined,
              status: "Busy: wait for the current operation",
            },
            [],
          ]
        : [next, cmds]
    }
    case "ConversationsLoaded":
      return [
        {
          ...s,
          source: a.items,
          conversations: sortConversations(a.items, s.sort),
          listCursor: clamp(s.listCursor, a.items.length),
          marked: [],
          loading: false,
          status: `${a.items.length} conversations`,
        },
        [],
      ]
    case "MessagesLoaded":
      return [
        {
          ...s,
          messages: a.items,
          messageCursor: Math.max(0, a.items.length - 1),
          marked: [],
          loading: false,
          status: `${a.items.length} messages`,
        },
        [],
      ]
    case "Deleted":
      return [
        {
          ...s,
          loading: true,
          marked: [],
          status: `Deleted ${a.what}. Refreshing…`,
          // a deleted conversation's thread is gone; a deleted message's thread is re-read below
          messages: a.reload === "conversations" ? [] : s.messages,
        },
        [reloadCmd(a.reload)],
      ]
    case "Failed":
      return a.reload !== undefined
        ? [
            { ...s, marked: [], loading: true, status: `Error: ${a.message}. Refreshing…` },
            [reloadCmd(a.reload)],
          ]
        : [{ ...s, loading: false, status: `Error: ${a.message}` }, []]
  }
}
