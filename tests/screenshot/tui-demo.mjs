/**
 * Renders the real TUI view (`src/tui/run.tsx`) with a hardcoded, purely fictional dataset and
 * exits. It is driven by `tui.tape` (vhs), which takes `Screenshot assets/tui.png`.
 *
 * Usage (from the repository root, after `nix develop -c npm run build`):
 *   nix develop -c nix shell nixpkgs#vhs -c tests/screenshot/tui.sh
 *
 * Privacy: nothing here is read from the account, the profile, the address book, the environment
 * or the network. The conversations are Docker container names (no people at all), every name and
 * every text below is a constant in this file, and the self-check before rendering fails loudly
 * if a name is not on the allowlist or a phone-number-like string appears.
 */
import { createElement } from "react"
import { render } from "ink"
import { Conversation, Message } from "../../dist/Domain.js"
import { layoutFor } from "../../dist/tui/layout.js"
import { key, initialState, update } from "../../dist/tui/state.js"
import { View } from "../../dist/tui/run.js"

/** The only names that may ever appear in the screenshot: Docker-style random container names. */
const CONTAINER_NAMES = new Set([
  "quirky-wiles",
  "angry-tesla",
  "nostalgic-bose",
  "elegant-pearson",
  "jolly-hamilton",
  "serene-kepler",
  "vibrant-arding",
  "humble-fermi",
])

const conversations = [
  new Conversation({
    id: "demo-1",
    name: "quirky-wiles",
    snippet: "See you at 18:00!",
    timestamp: "10:42",
    unread: true,
  }),
  new Conversation({
    id: "demo-2",
    name: "angry-tesla",
    snippet: "Sounds good to me",
    timestamp: "10:15",
    unread: false,
  }),
  new Conversation({
    id: "demo-3",
    name: "nostalgic-bose",
    snippet: "Movie night on Friday?",
    timestamp: "09:58",
    unread: false,
  }),
  new Conversation({
    id: "demo-4",
    name: "elegant-pearson",
    snippet: "The photos are uploaded",
    timestamp: "09:31",
    unread: false,
  }),
  new Conversation({
    id: "demo-5",
    name: "jolly-hamilton",
    snippet: "Thanks for your help!",
    timestamp: "09:02",
    unread: false,
  }),
  new Conversation({
    id: "demo-6",
    name: "serene-kepler",
    snippet: "Call me when you are free",
    timestamp: "08:47",
    unread: false,
  }),
  new Conversation({
    id: "demo-7",
    name: "vibrant-arding",
    snippet: "Coffee tomorrow morning?",
    timestamp: "Yesterday",
    unread: false,
  }),
  new Conversation({
    id: "demo-8",
    name: "humble-fermi",
    snippet: "Have a nice weekend!",
    timestamp: "Yesterday",
    unread: false,
  }),
]

/** Oldest first (the order the TUI displays), indexes count from the newest message. */
const messages = [
  new Message({
    index: 7,
    direction: "incoming",
    sender: "quirky-wiles",
    text: "Hi! Are we still meeting up today?",
    time: "09:12",
  }),
  new Message({
    index: 6,
    direction: "outgoing",
    sender: "me",
    text: "Yes, 18:00 at the usual place",
    time: "09:14",
  }),
  new Message({
    index: 5,
    direction: "incoming",
    sender: "quirky-wiles",
    text: "Perfect. Should I bring something?",
    time: "09:20",
  }),
  new Message({
    index: 4,
    direction: "outgoing",
    sender: "me",
    text: "That would be great, thanks",
    time: "09:25",
  }),
  new Message({
    index: 3,
    direction: "incoming",
    sender: "quirky-wiles",
    text: "Done, it is all packed",
    time: "09:31",
  }),
  new Message({
    index: 2,
    direction: "outgoing",
    sender: "me",
    text: "Great, see you at 18:00!",
    time: "09:40",
  }),
  new Message({
    index: 1,
    direction: "incoming",
    sender: "quirky-wiles",
    text: "See you at 18:00!",
    time: "10:42",
  }),
].map((m) => m)

/** Fail loudly on anything that is not on the allowlist or looks like a phone number. */
const selfCheck = (state) => {
  for (const c of state.conversations) {
    if (!CONTAINER_NAMES.has(c.name))
      throw new Error(`non-fictional name: ${JSON.stringify(c.name)}`)
  }
  for (const m of state.messages) {
    if (m.sender !== "me" && !CONTAINER_NAMES.has(m.sender))
      throw new Error(`non-fictional sender: ${JSON.stringify(m.sender)}`)
  }
  if (/\+\d{6,}/.test(JSON.stringify(state)))
    throw new Error("phone-number-like string in the demo data")
}

const [loaded] = update(initialState, { _tag: "ConversationsLoaded", items: conversations })
const [opened] = update(loaded, { _tag: "Key", key: key({ input: "l" }), pageSize: 20 })
const [state] = update(opened, { _tag: "MessagesLoaded", items: messages })
selfCheck(state)

const rows = process.stdout.rows ?? 24
const columns = process.stdout.columns ?? 100

process.stdout.write("\x1b[?1049h\x1b[2J\x1b[H\x1b[?25l")
try {
  const instance = render(
    createElement(View, { state, layout: layoutFor(rows, columns, false), logs: undefined }),
  )
  await new Promise((resolve) => setTimeout(resolve, 3000))
  instance.unmount()
} finally {
  process.stdout.write("\x1b[?25h\x1b[?1049l")
}
