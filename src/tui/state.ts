import { searchContacts, type Contact } from "../Contacts.js"
import type { Conversation, Message } from "../Domain.js"
import { fingerprint } from "../Parse.js"
import { cleanOutgoing, decideSend, normalizePhone } from "../SendPolicy.js"
import { defaultSort, describeSort, sortConversations, type Sort } from "./sort.js"

export type Pane = "list" | "messages"
export type Mode =
  | "normal"
  | "search"
  | "command"
  | "confirm-delete"
  /** Typing a message (`R`); Enter asks for confirmation, nothing is sent yet. */
  | "compose"
  /** The cleaned text is in `input`; only `y` sends it. */
  | "confirm-send"
  /** Typing the phone number of a new chat (`i`). */
  | "new-number"
  | "help"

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
  /** Conversation ids being deleted right now: shown orange and not openable until the batch ends. */
  readonly deleting: ReadonlyArray<string>
  /** The user's address book (empty without a configured contacts command). */
  readonly contacts: ReadonlyArray<Contact>
  /** Index into the contacts matching the number prompt's text while cycling with Tab. */
  readonly pick: number | undefined
  /** While composing the first message of a new chat: the recipient's number. */
  readonly newTo: string | undefined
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
  deleting: [],
  contacts: [],
  pick: undefined,
  newTo: undefined,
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
  /** Send one confirmed text to exactly this conversation. */
  | {
      readonly _tag: "Send"
      readonly conversation: Conversation
      readonly text: string
      /** What to re-read afterwards (also after a failure: the message may have gone out). */
      readonly reload: Reload
    }
  /** Start a new chat with this phone number and send the first (confirmed) message. */
  | { readonly _tag: "SendNew"; readonly number: string; readonly text: string }
  /** Archive these conversations (whole history) into a new JSON file. */
  | { readonly _tag: "Export"; readonly conversations: ReadonlyArray<Conversation> }
  | { readonly _tag: "Quit" }

export type Action =
  | { readonly _tag: "Sent"; readonly to: string; readonly reload: Reload }
  | {
      readonly _tag: "Exported"
      readonly path: string
      readonly conversations: number
      readonly messages: number
    }
  | { readonly _tag: "Key"; readonly key: Key; readonly pageSize: number }
  | { readonly _tag: "ConversationsLoaded"; readonly items: ReadonlyArray<Conversation> }
  | { readonly _tag: "MessagesLoaded"; readonly items: ReadonlyArray<Message> }
  /** One conversation of a delete batch is gone: drop it from the list right away. */
  | { readonly _tag: "ConversationRemoved"; readonly id: string }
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
  if (conversation !== undefined && s.deleting.includes(conversation.id))
    return [{ ...s, status: `${conversation.name} is being deleted` }, []]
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
  const deleting = cmd._tag === "DeleteConversations" ? cmd.conversations.map((c) => c.id) : []
  return [{ ...s, mode: "normal", marked: [], deleting, loading: true, status: "Deleting…" }, [cmd]]
}

/** The number, plus the address-book name(s) it belongs to, so the review shows who it is. */
const describeRecipient = (contacts: ReadonlyArray<Contact>, number: string): string => {
  const names = contacts.filter((c) => c.number === number).map((c) => c.name)
  return names.length === 0 ? number : `${number} (${[...new Set(names)].join(", ")})`
}

/** `R`: reply, i.e. write a message into the conversation under the cursor (or the open one). */
const startCompose = (s: State): Update => {
  const conversation = selected(s)
  return conversation === undefined
    ? [{ ...s, pending: undefined, status: "No conversation selected" }, []]
    : [
        {
          ...s,
          mode: "compose",
          input: "",
          pending: undefined,
          status: `Message to ${conversation.name}: Enter to review, Esc cancels`,
        },
        [],
      ]
}

/** Enter in compose mode: show exactly what would be sent and wait for `y`. */
const askSend = (s: State): Update => {
  const conversation = selected(s)
  const text = cleanOutgoing(s.input)
  const target =
    s.newTo !== undefined
      ? `a NEW chat with ${describeRecipient(s.contacts, s.newTo)}`
      : conversation === undefined
        ? undefined
        : JSON.stringify(conversation.name)
  return target === undefined || decideSend({ text, yes: true, dryRun: false })._tag === "Empty"
    ? [{ ...s, mode: "normal", input: "", newTo: undefined, status: "Nothing to send" }, []]
    : [
        {
          ...s,
          mode: "confirm-send",
          input: text,
          status: `Send ${JSON.stringify(text)} to ${target}? (y/N)`,
        },
        [],
      ]
}

const confirmSend = (s: State): Update => {
  const conversation = selected(s)
  const text = cleanOutgoing(s.input)
  const sending: State = {
    ...s,
    mode: "normal",
    input: "",
    newTo: undefined,
    loading: true,
    status: "Sending…",
  }
  if (text !== "" && s.newTo !== undefined) {
    return [sending, [{ _tag: "SendNew", number: s.newTo, text }]]
  }
  if (conversation === undefined || text === "") {
    return [{ ...s, mode: "normal", input: "", newTo: undefined, status: "Nothing to send" }, []]
  }
  const reload: Reload = s.pane === "messages" ? conversation : "conversations"
  return [sending, [{ _tag: "Send", conversation, text, reload }]]
}

/** The new-chat prompt's instruction, also restored when the input is cleared again. */
export const newChatPrompt = (contacts: ReadonlyArray<Contact>): string =>
  contacts.length > 0
    ? "New chat: type a name or a number like +491701234567, Tab picks a contact, Esc cancels"
    : "New chat: phone number like +491701234567, Enter to continue, Esc cancels"

/**
 * The prompt's candidate list: every contact (sorted) while the input is empty, then the matches.
 * An empty query still shows the full list, so the candidates are always visible.
 */
export const candidateContacts = (
  contacts: ReadonlyArray<Contact>,
  input: string,
): ReadonlyArray<Contact> =>
  input.trim() === ""
    ? [...contacts].sort((a, b) => a.name.localeCompare(b.name) || a.number.localeCompare(b.number))
    : searchContacts(contacts, input)

/** The bottom line while the new chat prompt is open: the typed text plus the hint. */
export const numberPromptLine = (s: State): string =>
  s.status === "" ? `number> ${s.input}` : `number> ${s.input}  ${s.status}`

/** `i`: start a NEW chat; first ask for the recipient's phone number (international format). */
const startNew = (s: State): Update => [
  {
    ...s,
    mode: "new-number",
    input: "",
    newTo: undefined,
    pending: undefined,
    pick: undefined,
    status: newChatPrompt(s.contacts),
  },
  [],
]

/** What the number prompt tells about the address-book matches for the current text. */
const matchHint = (s: State, matches: ReadonlyArray<Contact>, pick: number | undefined): string => {
  if (s.contacts.length === 0) return newChatPrompt(s.contacts)
  const chosen = pick === undefined ? undefined : matches[pick]
  if (chosen !== undefined) {
    return `${chosen.name} ${chosen.number} (${(pick ?? 0) + 1}/${matches.length}): Enter uses it, Tab next, Esc cancels`
  }
  if (s.input.trim() === "") return newChatPrompt(s.contacts)
  if (matches.length === 0) {
    const number = normalizePhone(s.input)
    return number === undefined
      ? "No matching contact"
      : `No matching contact (Enter uses ${number})`
  }
  return `${matches.length} matching contact${matches.length === 1 ? "" : "s"}: Tab to choose`
}

/** Typing in the number prompt: edit the text, Tab cycles through matching contacts. */
const numberInput = (s: State, k: Key): Update => {
  if (k.escape) return [{ ...s, mode: "normal", input: "", newTo: undefined, pick: undefined }, []]
  if (k.return) return askNumber(s)
  if (k.tab) {
    const matches = candidateContacts(s.contacts, s.input)
    if (matches.length === 0) return [{ ...s, status: matchHint(s, matches, undefined) }, []]
    const pick = s.pick === undefined ? 0 : (s.pick + 1) % matches.length
    return [{ ...s, pick, status: matchHint(s, matches, pick) }, []]
  }
  const input = k.backspace
    ? s.input.slice(0, -1)
    : k.ctrl || k.input === ""
      ? s.input
      : s.input + k.input
  if (input === s.input) return [s, []]
  const next = { ...s, input, pick: undefined }
  return [{ ...next, status: matchHint(next, candidateContacts(s.contacts, input), undefined) }, []]
}

const askNumber = (s: State): Update => {
  const picked = s.pick === undefined ? undefined : candidateContacts(s.contacts, s.input)[s.pick]
  const number = picked === undefined ? normalizePhone(s.input) : picked.number
  if (number !== undefined) {
    return [
      {
        ...s,
        mode: "compose",
        input: "",
        newTo: number,
        pick: undefined,
        status: `Message to NEW chat with ${describeRecipient(s.contacts, number)}: Enter to review, Esc cancels`,
      },
      [],
    ]
  }
  return [
    {
      ...s,
      mode: "new-number",
      status:
        s.contacts.length === 0
          ? "Not an international phone number (+49…); names are not searched"
          : candidateContacts(s.contacts, s.input).length > 0
            ? "Not an international phone number (+49…): Tab picks a matching contact"
            : "Not an international phone number (+49…) and no matching contact",
    },
    [],
  ]
}

/**
 * `e`: archive the marked conversations (or the one under the cursor / the open one).
 * `E`: archive every conversation in the list. Exporting never changes anything on the account.
 */
const startExport = (s: State, all: boolean): Update => {
  const marked = s.conversations.filter((c) => s.marked.includes(c.id))
  const current = selected(s)
  const conversations = all
    ? s.conversations
    : s.pane === "list" && marked.length > 0
      ? marked
      : current === undefined
        ? []
        : [current]
  return conversations.length === 0
    ? [{ ...s, pending: undefined, status: "Nothing to export" }, []]
    : [
        {
          ...s,
          pending: undefined,
          marked: [],
          loading: true,
          status: `Exporting ${conversations.length} conversation${conversations.length === 1 ? "" : "s"}…`,
        },
        [{ _tag: "Export", conversations }],
      ]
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
  if (k.escape) return [{ ...s, mode: "normal", input: "", newTo: undefined }, []]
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
    case "R":
      return startCompose(s)
    case "i":
      return startNew(s)
    case "e":
      return startExport(s, false)
    case "E":
      return startExport(s, true)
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
    case "compose":
      return textInput(s, k, askSend)
    case "new-number":
      return numberInput(s, k)
    case "confirm-send":
      return k.input === "y"
        ? confirmSend(s)
        : [
            {
              ...s,
              mode: "normal",
              input: "",
              newTo: undefined,
              status: "Cancelled, nothing sent",
            },
            [],
          ]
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
      // an empty thread means its last message (or the whole conversation) is gone: back to the list
      if (a.items.length === 0 && s.pane === "messages")
        return [
          {
            ...s,
            pane: "list",
            messages: [],
            messageCursor: 0,
            marked: [],
            loading: true,
            status: "No messages left. Refreshing…",
          },
          [{ _tag: "LoadConversations" }],
        ]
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
    case "Sent":
      return [
        { ...s, loading: true, status: `Sent to ${a.to}. Refreshing…` },
        [reloadCmd(a.reload)],
      ]
    case "Exported":
      return [
        {
          ...s,
          loading: false,
          status: `Exported ${a.conversations} conversation${a.conversations === 1 ? "" : "s"} (${a.messages} messages) to ${a.path}`,
        },
        [],
      ]
    case "ConversationRemoved": {
      const source = s.source.filter((c) => c.id !== a.id)
      const conversations = s.conversations.filter((c) => c.id !== a.id)
      return [
        {
          ...s,
          source,
          conversations,
          deleting: s.deleting.filter((id) => id !== a.id),
          listCursor: clamp(s.listCursor, conversations.length),
        },
        [],
      ]
    }
    case "Deleted":
      return [
        {
          ...s,
          loading: true,
          marked: [],
          deleting: [],
          status: `Deleted ${a.what}. Refreshing…`,
          // a deleted conversation's thread is gone; a deleted message's thread is re-read below
          messages: a.reload === "conversations" ? [] : s.messages,
        },
        [reloadCmd(a.reload)],
      ]
    case "Failed":
      return a.reload !== undefined
        ? [
            {
              ...s,
              marked: [],
              deleting: [],
              loading: true,
              status: `Error: ${a.message}. Refreshing…`,
            },
            [reloadCmd(a.reload)],
          ]
        : [{ ...s, deleting: [], loading: false, status: `Error: ${a.message}` }, []]
  }
}
