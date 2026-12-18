import type { Conversation, Message } from "../Domain.js"
import { fingerprint } from "../Parse.js"

export type Pane = "list" | "messages"
export type Mode = "normal" | "search" | "command" | "confirm-delete" | "help"

export interface State {
  readonly conversations: ReadonlyArray<Conversation>
  readonly messages: ReadonlyArray<Message>
  readonly listCursor: number
  readonly messageCursor: number
  readonly pane: Pane
  readonly mode: Mode
  /** Text typed in search (`/`) or command (`:`) mode. */
  readonly input: string
  /** First key of a pending two-key sequence (`g`, `d`), if any. */
  readonly pending: "g" | "d" | undefined
  readonly status: string
  readonly loading: boolean
}

export const initialState: State = {
  conversations: [],
  messages: [],
  listCursor: 0,
  messageCursor: 0,
  pane: "list",
  mode: "normal",
  input: "",
  pending: undefined,
  status: "Loading conversations…",
  loading: true,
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
  | { readonly _tag: "DeleteConversation"; readonly conversation: Conversation }
  | {
      readonly _tag: "DeleteMessage"
      readonly conversation: Conversation
      readonly index: number
      /** Fingerprint of the text the user saw; the delete aborts if the row differs. */
      readonly expect: string
    }
  | { readonly _tag: "Quit" }

export type Action =
  | { readonly _tag: "Key"; readonly key: Key; readonly pageSize: number }
  | { readonly _tag: "ConversationsLoaded"; readonly items: ReadonlyArray<Conversation> }
  | { readonly _tag: "MessagesLoaded"; readonly items: ReadonlyArray<Message> }
  | { readonly _tag: "Deleted"; readonly what: string }
  | { readonly _tag: "Failed"; readonly message: string }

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
          loading: true,
          status: `Loading ${conversation.name}…`,
        },
        [{ _tag: "LoadMessages", conversation }],
      ]
}

const askDelete = (s: State): Update => {
  const label =
    s.pane === "list"
      ? selected(s)?.name
      : s.messages[s.messageCursor] === undefined
        ? undefined
        : `message #${s.messages[s.messageCursor]?.index}`
  return label === undefined
    ? [{ ...s, pending: undefined }, []]
    : [{ ...s, mode: "confirm-delete", pending: undefined, status: `Delete ${label}? (y/N)` }, []]
}

const confirmDelete = (s: State): Update => {
  const conversation = selected(s)
  if (conversation === undefined) return [{ ...s, mode: "normal", status: "" }, []]
  const message = s.messages[s.messageCursor]
  const cmd: Cmd =
    s.pane === "messages" && message !== undefined
      ? {
          _tag: "DeleteMessage",
          conversation,
          index: message.index,
          expect: fingerprint(message.text),
        }
      : { _tag: "DeleteConversation", conversation }
  return [{ ...s, mode: "normal", loading: true, status: "Deleting…" }, [cmd]]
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

const normalKey = (s: State, k: Key, pageSize: number): Update => {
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
    return [{ ...s, pane: s.pane === "list" ? "messages" : "list", pending: undefined }, []]
  if (k.return) return s.pane === "list" ? open(s) : [s, []]
  if (k.escape) return [{ ...s, pending: undefined, pane: "list", status: "" }, []]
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
      return [{ ...s, pane: "list", pending: undefined }, []]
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
    case "Key":
      return keyUpdate(s, a.key, a.pageSize)
    case "ConversationsLoaded":
      return [
        {
          ...s,
          conversations: a.items,
          listCursor: clamp(s.listCursor, a.items.length),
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
          loading: false,
          status: `${a.items.length} messages`,
        },
        [],
      ]
    case "Deleted":
      return [
        { ...s, loading: true, status: `Deleted ${a.what}. Refreshing…`, messages: [] },
        [{ _tag: "LoadConversations" }],
      ]
    case "Failed":
      return [{ ...s, loading: false, status: `Error: ${a.message}` }, []]
  }
}
