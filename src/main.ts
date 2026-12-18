#!/usr/bin/env node
import { chmodSync, mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Console, Effect } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { Browser, waitForPaired, type BrowserOptions } from "./Browser.js"
import { listConversations, resolveConversation } from "./Conversations.js"
import { DeleteNotConfirmed, MessageNotFound } from "./Domain.js"
import { fingerprint } from "./Parse.js"
import { deleteConversation, deleteMessage, findMessages, readMessages } from "./Messages.js"
import { formatConversations, formatHits, formatMessages, toJson } from "./Output.js"

// ---- composition root: the only place that reads ambient process state ----
// XDG spec: a relative XDG_DATA_HOME must be ignored.
const xdgDataHome = process.env["XDG_DATA_HOME"]
const dataHome =
  xdgDataHome !== undefined && isAbsolute(xdgDataHome)
    ? xdgDataHome
    : join(homedir(), ".local", "share")
const defaultProfile = join(dataHome, "google-messages", "profile")
const executablePath = process.env["GOOGLE_MESSAGES_CHROMIUM"]
// Explicit opt-out only (e.g. unprivileged containers); the sandbox is on by default.
const sandbox = process.env["GOOGLE_MESSAGES_NO_SANDBOX"] !== "1"

const root = Command.make("gm").pipe(
  Command.withDescription(
    "Unofficial CLI to list, read, find and delete messages in Google Messages for web",
  ),
  Command.withSharedFlags({
    json: Flag.Boolean("json").pipe(
      Flag.withDescription("Machine-readable JSON output"),
      Flag.withDefault(false),
    ),
    headed: Flag.Boolean("headed").pipe(
      Flag.withDescription("Show the browser window"),
      Flag.withDefault(false),
    ),
    profile: Flag.String("profile").pipe(
      Flag.withDescription("Browser profile directory holding the paired session"),
      Flag.withDefault(defaultProfile),
    ),
  }),
)

const browserOptions = (
  r: { headed: boolean; profile: string },
  headed = r.headed,
): BrowserOptions => {
  mkdirSync(r.profile, { recursive: true, mode: 0o700 })
  // mkdir's mode only applies to directories it creates: enforce it on pre-existing ones too.
  chmodSync(r.profile, 0o700)
  return { profileDir: r.profile, headed, executablePath, sandbox }
}

/** Run an effect against a paired browser session. */
const session = Effect.fnUntraced(function* <A, E, R>(program: Effect.Effect<A, E, R | Browser>) {
  const r = yield* root
  return yield* program.pipe(Effect.provide(Browser.layer(browserOptions(r))))
})

const print = <A>(r: { json: boolean }, value: A, text: (a: A) => string) =>
  Console.log(r.json ? toJson(value) : text(value))

const limitFlag = (fallback: number) =>
  Flag.Int("limit").pipe(Flag.withAlias("n"), Flag.withDefault(fallback))

const login = Command.make(
  "login",
  {},
  Effect.fn(function* () {
    const r = yield* root
    yield* Console.error("Opening browser: scan the QR code with Google Messages on your phone…")
    yield* Effect.gen(function* () {
      const { page } = yield* Browser
      yield* waitForPaired(page, 300_000)
      yield* Console.log("Paired. The session is stored in " + r.profile)
    }).pipe(Effect.provide(Browser.layerUnchecked(browserOptions(r, true))))
  }),
).pipe(Command.withDescription("Pair this tool with your phone (opens a visible browser)"))

const list = Command.make(
  "list",
  { limit: limitFlag(30), unread: Flag.Boolean("unread").pipe(Flag.withDefault(false)) },
  Effect.fn(function* ({ limit, unread }) {
    const r = yield* root
    const items = yield* session(listConversations({ limit, unreadOnly: unread }))
    yield* print(r, items, formatConversations)
  }),
).pipe(Command.withDescription("List conversations"), Command.withAlias("ls"))

const read = Command.make(
  "read",
  { conversation: Argument.String("conversation"), limit: limitFlag(50) },
  Effect.fn(function* ({ conversation, limit }) {
    const r = yield* root
    const messages = yield* session(
      Effect.gen(function* () {
        const c = yield* resolveConversation(conversation, false)
        return yield* readMessages(c, limit)
      }),
    )
    yield* print(r, messages, formatMessages)
  }),
).pipe(Command.withDescription("Read messages of a conversation (id or name)"))

const find = Command.make(
  "find",
  {
    query: Argument.String("query"),
    in: Flag.String("in").pipe(Flag.optional),
  },
  Effect.fn(function* ({ query, in: inConversation }) {
    const r = yield* root
    const hits = yield* session(
      findMessages(query, inConversation._tag === "Some" ? inConversation.value : undefined),
    )
    yield* print(r, hits, formatHits)
  }),
).pipe(Command.withDescription("Search messages"))

const del = Command.make(
  "delete",
  {
    conversation: Argument.String("conversation"),
    message: Flag.Int("message").pipe(
      Flag.withDescription("Delete only the message with this index (0 = newest, see `read`)"),
      Flag.optional,
    ),
    expect: Flag.String("expect").pipe(
      Flag.withDescription(
        "Message fingerprint printed by --dry-run (required with --message --yes)",
      ),
      Flag.optional,
    ),
    yes: Flag.Boolean("yes").pipe(
      Flag.withDescription("Confirm deletion"),
      Flag.withDefault(false),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Only show what would be deleted"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn(function* ({ conversation, message, expect, yes, dryRun }) {
    yield* session(
      Effect.gen(function* () {
        // Exact id/name only: a partial name must never select something to delete.
        const c = yield* resolveConversation(conversation, true)
        const messageText =
          message._tag === "Some"
            ? (yield* readMessages(c, message.value + 1)).find((m) => m.index === message.value)
            : undefined
        if (message._tag === "Some" && messageText === undefined) {
          return yield* new MessageNotFound({ index: message.value })
        }
        // JSON-quote untrusted names/text so they cannot forge the confirmation line.
        const target =
          message._tag === "Some"
            ? `message #${message.value} ${JSON.stringify(messageText?.text)} in ${JSON.stringify(c.name)} (${c.id})`
            : `conversation ${JSON.stringify(c.name)} (${c.id})`
        if (dryRun) {
          const fp =
            messageText === undefined
              ? ""
              : `\nre-run with: --yes --expect ${fingerprint(messageText.text)}`
          return yield* Console.log(`Would delete ${target}${fp}`)
        }
        if (!yes) return yield* new DeleteNotConfirmed({ target })
        if (message._tag === "Some") {
          // The index alone is not enough: bind the delete to the text that was reviewed.
          if (expect._tag === "None") {
            return yield* new DeleteNotConfirmed({
              target: `${target} (deleting a message needs --expect <fingerprint> from --dry-run)`,
            })
          }
          yield* deleteMessage(c, message.value, expect.value)
        } else {
          yield* deleteConversation(c)
        }
        yield* Console.log(`Deleted ${target}`)
      }),
    )
  }),
).pipe(Command.withDescription("Delete a conversation or a single message (irreversible)"))

const tui = Command.make(
  "tui",
  {},
  Effect.fn(function* () {
    const r = yield* root
    const { runTui } = yield* Effect.promise(() => import("./tui/run.js"))
    yield* runTui(browserOptions(r))
  }),
).pipe(Command.withDescription("Interactive terminal UI with vim-style keybindings"))

root.pipe(
  Command.withSubcommands([login, list, read, find, del, tui]),
  Command.run({ version: "0.1.0" }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
)
