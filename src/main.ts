#!/usr/bin/env node
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Console, Effect, Layer } from "effect"
import { stderrDebugLayer } from "./DebugLog.js"
import { probeComposeFlow, probeDeleteFlow, probeMessageFlow, probeNewChatFlow } from "./Probe.js"
import { defaultSort, sortChoices } from "./tui/sort.js"
import { Argument, Command, Flag } from "effect/cli"
import {
  Browser,
  isBrowserRunning,
  prepareProfileDir,
  serveBrowser,
  startLoginBrowser,
  stopServer,
  type BrowserOptions,
} from "./Browser.js"
import { listConversations, pickConversation, resolveConversation } from "./Conversations.js"
import { defaultArchiveName } from "./Archive.js"
import { ALL_MESSAGES, readForExport, writeArchive } from "./Export.js"
import {
  AmbiguousContact,
  ContactNotFound,
  ContactsNotConfigured,
  DeleteNotConfirmed,
  DoctorFailed,
  EmptyMessage,
  InvalidPhoneNumber,
  InvalidProfile,
  MessageNotFound,
  NothingToExport,
  SendNotConfirmed,
} from "./Domain.js"
import {
  cleanOutgoing,
  decideSend,
  describeNewChat,
  describeSend,
  normalizePhone,
} from "./SendPolicy.js"
import { formatDoctor, missingRequired, runDoctor } from "./Doctor.js"
import { diffSkeletons, type Skeletons } from "./Skeleton.js"
import { decideDelete, describeTarget, dryRunText } from "./DeletePolicy.js"
import {
  completionEntries,
  formatCompletionEntries,
  formatContacts,
  resolveRecipient,
  searchContacts,
} from "./Contacts.js"
import { loadContacts } from "./ContactsSource.js"
import { parseEnv } from "./Env.js"
import { fingerprint } from "./Parse.js"
import { redactUiLabel } from "./Redact.js"
import {
  deleteConversation,
  deleteMessage,
  findMessages,
  readMessages,
  sendMessage,
  sendToNumber,
} from "./Messages.js"
import { formatConversations, formatHits, formatMessages, toJson } from "./Output.js"

// ---- composition root: the only place that reads ambient process state ----
// Fail fast: a bad environment stops the tool before it touches the browser or your messages.
const readTextIfPresent = (path: string): string | undefined =>
  existsSync(path) ? readFileSync(path, "utf8") : undefined
// The config file must be a small, regular, privately-writable file; statSync gives the facts
// parseEnv checks (size, mode, regular file) without it having to touch the filesystem.
const statFileIfPresent = (
  path: string,
): { size: number; mode: number; isFile: boolean } | undefined => {
  const st = statSync(path, { throwIfNoEntry: false })
  return st === undefined ? undefined : { size: st.size, mode: st.mode, isFile: st.isFile() }
}
const parsedEnv = parseEnv(process.env, homedir(), existsSync, readTextIfPresent, statFileIfPresent)
if (parsedEnv._tag === "Invalid") {
  process.stderr.write(
    `gm: invalid environment:\n${parsedEnv.problems.map((p) => `  - ${p}`).join("\n")}\n`,
  )
  process.exit(2)
}
// An installed Chrome/Chromium: Google rejects sign-in in Playwright's bundled "Chrome for
// Testing". See Executable.ts for the lookup order.
const { defaultProfile, port, sandbox, contactsCommand, defaultCountryCode } = parsedEnv.env
const executablePath = parsedEnv.env.executablePath ?? "chromium"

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
    takeOver: Flag.Boolean("take-over").pipe(
      Flag.withDescription(
        "If Messages for web is active elsewhere (e.g. Firefox), click 'Use here' and displace it",
      ),
      Flag.withDefault(false),
    ),
    debug: Flag.Boolean("debug").pipe(
      Flag.withDescription(
        "Log what the tool is doing (steps, selectors, timings; never message content): " +
          "to stderr, or into a panel under the status line in the TUI",
      ),
      Flag.withDefault(false),
    ),
    profile: Flag.String("profile").pipe(
      Flag.withDescription("Browser profile directory holding the paired session"),
      Flag.withDefault(defaultProfile),
    ),
  }),
)

/**
 * Browser options for one command run. The profile directory is validated and prepared FIRST
 * (never a symlink, never an unrelated directory); a bad `--profile` fails the command with
 * `InvalidProfile` before the browser or the profile lock is touched.
 */
const browserOptions = (
  r: { headed: boolean; profile: string; takeOver: boolean; debug: boolean },
  headed = r.headed,
  keepSession = false,
): Effect.Effect<BrowserOptions, InvalidProfile> =>
  Effect.try({
    try: () => {
      prepareProfileDir(r.profile)
      return {
        profileDir: r.profile,
        headed,
        executablePath,
        port,
        sandbox,
        takeOver: r.takeOver,
        pid: process.pid,
        keepSession,
        debug: r.debug,
      }
    },
    catch: (e) => new InvalidProfile({ message: e instanceof Error ? e.message : String(e) }),
  })

/** Run an effect against a paired browser session. */
const session = Effect.fnUntraced(function* <A, E, R>(program: Effect.Effect<A, E, R | Browser>) {
  const r = yield* root
  const o = yield* browserOptions(r)
  const browser = Browser.layer(o)
  return yield* program.pipe(
    Effect.provide(r.debug ? browser.pipe(Layer.provideMerge(stderrDebugLayer)) : browser),
  )
})

const print = <A>(r: { json: boolean }, value: A, text: (a: A) => string) =>
  Console.log(r.json ? toJson(value) : text(value))

const limitFlag = (fallback: number) =>
  Flag.Int("limit").pipe(Flag.withAlias("n"), Flag.withDefault(fallback))

const serve = Command.make(
  "serve",
  {
    keepSession: Flag.Boolean("keep-session").pipe(
      Flag.withDescription(
        "Also load Messages for web in the server and keep it loaded: later commands are " +
          "near-instant, but this browser then holds the session (your Firefox shows 'Use here')",
      ),
      Flag.withDefault(false),
    ),
  },
  Effect.fn(function* ({ keepSession }) {
    const r = yield* root
    const o = yield* browserOptions(r, r.headed, keepSession)
    yield* Effect.scoped(
      Effect.gen(function* () {
        // The port the browser really listens on (auto-picked when no port was configured).
        const { port: servePort } = yield* serveBrowser(o)
        if (keepSession) {
          // warm up once: load Messages (and click through "Use here" if --take-over)
          yield* Effect.scoped(Layer.build(Browser.layer(o)))
        }
        yield* Console.error(
          `gm serve: browser ready on port ${servePort} (pid ${o.pid}). ` +
            "Later gm commands and the TUI attach to it. Stop with Ctrl-C or `gm stop`.",
        )
        yield* Effect.never
      }).pipe(Effect.provide(r.debug ? stderrDebugLayer : Layer.empty)),
    )
  }),
).pipe(
  Command.withDescription(
    "Start the headless browser once and keep it running, so other gm commands are fast",
  ),
)

const stop = Command.make(
  "stop",
  {},
  Effect.fn(function* () {
    const r = yield* root
    const result = yield* stopServer(r.profile)
    if (result._tag === "stopped") {
      yield* Console.log("gm serve stopped")
    } else if (result._tag === "none") {
      yield* Console.log("no gm serve is running")
    } else {
      // The recorded pid could not be verified (and was therefore NOT signalled): the user
      // must decide, killing an innocent recycled process is worse than leaving it running.
      yield* Console.error(
        `gm: could not verify the recorded gm serve process (pid ${result.pid}): ` +
          "kill it yourself or remove the server file",
      )
      yield* Effect.sync(() => {
        process.exitCode = 1
      })
    }
  }),
).pipe(Command.withDescription("Stop a running `gm serve`"))

const login = Command.make(
  "login",
  {},
  Effect.fn(function* () {
    const r = yield* root
    const o = yield* browserOptions(r, true)
    if (yield* isBrowserRunning(o.profileDir, o.port)) {
      return yield* Console.log(
        o.port !== undefined
          ? `A browser is already running on port ${o.port}: sign in there.`
          : "A browser is already running on this profile: sign in there.",
      )
    }
    yield* startLoginBrowser(o)
    yield* Console.log(
      [
        `Started ${o.executablePath} as a normal process (no automation flags; Google rejects`,
        "sign-in in automation-controlled browsers, and no longer offers QR pairing). In its window:",
        "  1. Sign in to your Google account and open Messages for web.",
        "  2. Confirm the pairing on your phone (Messages shows an emoji to tap).",
        `  3. Quit that browser completely (Cmd-Q): the session is stored in ${r.profile}.`,
        "Later commands start it headless on that profile and attach over a local debugging port.",
      ].join("\n"),
    )
  }),
).pipe(Command.withDescription("Sign in by hand in a normal (non-automated) browser window"))

/** Developer aid: print what the live page looks like so `Selectors.ts` can be fixed. */
const inspect = Command.make(
  "inspect",
  {
    newChatFlow: Flag.Boolean("new-chat-flow").pipe(
      Flag.withDescription(
        "Print ONLY how starting a new chat works (recipient field structure). Read-only: " +
          "nothing is typed, selected or sent",
      ),
      Flag.withDefault(false),
    ),
    composeFlow: Flag.Boolean("compose-flow").pipe(
      Flag.withDescription(
        "Print ONLY how composing and replying work (compose area structure, message menu " +
          "entries). Read-only: nothing is typed or sent",
      ),
      Flag.withDefault(false),
    ),
    messageFlow: Flag.Boolean("message-flow").pipe(
      Flag.withDescription(
        "Print ONLY the single-message delete flow: right-click the newest message of the first " +
          "conversation, record its menu and confirmation dialog, then cancel (nothing is deleted)",
      ),
      Flag.withDefault(false),
    ),
    deleteFlow: Flag.Boolean("delete-flow").pipe(
      Flag.withDescription(
        "Print ONLY the delete flow: open the first conversation's options menu and the delete confirmation dialog " +
          "to record their structure, then cancel (nothing is deleted)",
      ),
      Flag.withDefault(false),
    ),
  },
  Effect.fn(function* ({ deleteFlow, messageFlow, composeFlow, newChatFlow }) {
    const r = yield* root
    const info = yield* Effect.gen(function* () {
      const { page } = yield* Browser
      yield* Effect.promise(() => page.waitForTimeout(8_000))
      // Compact output for pasting: with --delete-flow only the delete flow is printed.
      if (newChatFlow) {
        return yield* Effect.promise(async () => ({ newChatFlow: await probeNewChatFlow(page) }))
      }
      if (composeFlow) {
        return yield* Effect.promise(async () => ({ composeFlow: await probeComposeFlow(page) }))
      }
      if (messageFlow) {
        return yield* Effect.promise(async () => ({ messageFlow: await probeMessageFlow(page) }))
      }
      if (deleteFlow) {
        return yield* Effect.promise(async () => ({ deleteFlow: await probeDeleteFlow(page) }))
      }
      return yield* Effect.promise(async () => {
        const evaluated = await page.evaluate(() => {
          const skeleton = (el: Element | null, depth = 0): string =>
            el === null || depth > 8
              ? ""
              : `${"  ".repeat(depth)}${el.tagName.toLowerCase()}${
                  typeof el.className === "string" && el.className.trim() !== ""
                    ? "." + el.className.trim().split(/\s+/).join(".")
                    : ""
                }[${el
                  .getAttributeNames()
                  .filter((n) => n !== "class")
                  .join(",")}]\n` + [...el.children].map((c) => skeleton(c, depth + 1)).join("")
          return {
            customElements: [
              ...new Set(
                [...document.querySelectorAll("*")]
                  .map((e) => e.tagName.toLowerCase())
                  .filter((t) => t.includes("-")),
              ),
            ],
            // Raw pairs only: redaction happens OUTSIDE the page, in Node, so the redaction
            // logic cannot be bypassed by page-side string handling. Labels may embed names,
            // emails or message text; only a known UI action word may survive (allowlist-based
            // redaction), so a bare contact name can no longer leak into pasted output.
            ariaLabels: [...document.querySelectorAll("[aria-label]")].slice(0, 60).map((e) => ({
              tag: e.tagName.toLowerCase(),
              label: e.getAttribute("aria-label") ?? "",
            })),
            // Structure only: tag.class[attribute names]; text, ids and label values are dropped.
            listItemSkeleton: skeleton(document.querySelector("mws-conversation-list-item")),
            messageRowSkeleton: skeleton(document.querySelector("mws-message-wrapper")),
          }
        })
        const ariaLabels = [
          ...new Set(
            evaluated.ariaLabels
              .filter((x) => x.label.trim() !== "")
              .map((x) => `${x.tag}[aria-label=${redactUiLabel(x.label)}]`),
          ),
        ]
        return {
          url: page.url(),
          title: await page.title(),
          ...evaluated,
          ariaLabels,
        }
      })
    }).pipe(Effect.provide(Browser.layerUnchecked(yield* browserOptions(r))))
    yield* Console.log(toJson(info))
  }),
).pipe(Command.withDescription("Print the live page structure (for fixing selectors)"))

/**
 * Drift detector: checks every selector against the live site and, with --against, compares the
 * live DOM structure with a recorded skeleton. Exits non-zero when the UI no longer matches.
 */
const doctor = Command.make(
  "doctor",
  {
    record: Flag.String("record").pipe(
      Flag.withDescription("Write the live structure skeleton (no text/ids) to this JSON file"),
      Flag.optional,
    ),
    against: Flag.String("against").pipe(
      Flag.withDescription("Compare the live structure with this recorded skeleton JSON file"),
      Flag.optional,
    ),
  },
  Effect.fn(function* ({ record, against }) {
    const report = yield* session(runDoctor())
    if (record._tag === "Some") {
      // Atomic private write: the skeleton file never appears half-written, and it is 0600
      // from the first byte (rename overwrites, so current semantics are preserved).
      const tmp = `${record.value}.gm-tmp-${process.pid}-${Date.now()}`
      writeFileSync(tmp, toJson(report.skeletons) + "\n", { mode: 0o600 })
      renameSync(tmp, record.value)
    }
    const drift =
      against._tag === "Some"
        ? diffSkeletons(
            JSON.parse(readFileSync(against.value, "utf8")) as Skeletons,
            report.skeletons,
          )
        : []
    yield* Console.log(formatDoctor(report.checks, drift))
    const missing = missingRequired(report.checks)
    if (missing.length > 0 || drift.length > 0) return yield* new DoctorFailed({ missing, drift })
  }),
).pipe(
  Command.withDescription("Check selectors (and optionally DOM structure) against the live site"),
)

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
        const target = describeTarget(c, messageText)
        const decision = decideDelete({
          singleMessage: message._tag === "Some",
          expect: expect._tag === "Some" ? expect.value : undefined,
          yes,
          dryRun,
        })
        switch (decision._tag) {
          case "DryRun":
            return yield* Console.log(
              dryRunText(
                target,
                messageText === undefined ? undefined : fingerprint(messageText.text),
              ),
            )
          case "NeedYes":
            return yield* new DeleteNotConfirmed({ target })
          case "NeedExpect":
            return yield* new DeleteNotConfirmed({
              target: `${target} (deleting a message needs --expect <fingerprint> from --dry-run)`,
            })
          case "Proceed":
            // The index alone is not enough: a single message is bound to the reviewed text.
            yield* message._tag === "Some" && decision.expect !== undefined
              ? deleteMessage(c, message.value, decision.expect)
              : deleteConversation(c)
        }
        yield* Console.log(`Deleted ${target}`)
      }),
    )
  }),
).pipe(Command.withDescription("Delete a conversation or a single message (irreversible)"))

const exportCommand = Command.make(
  "export",
  {
    conversations: Argument.String("conversation").pipe(Argument.variadic()),
    all: Flag.Boolean("all").pipe(
      Flag.withDescription("Export every conversation of the list (see --limit)"),
      Flag.withDefault(false),
    ),
    limit: Flag.Int("limit").pipe(
      Flag.withDescription("With --all: how many conversations to scan"),
      Flag.withDefault(200),
    ),
    messages: Flag.Int("messages").pipe(
      Flag.withDescription("Newest messages per conversation (default: the whole history)"),
      Flag.withDefault(ALL_MESSAGES),
    ),
    out: Flag.String("out").pipe(
      Flag.withDescription(
        "Archive file to create (default: gm-export-<time>.json here); never overwrites",
      ),
      Flag.optional,
    ),
  },
  Effect.fn(function* ({ conversations, all, limit, messages, out }) {
    const r = yield* root
    if (all === conversations.length > 0) {
      return yield* new NothingToExport({
        reason: all
          ? "give either conversation names/ids or --all, not both"
          : "give conversation names/ids (exact) or --all",
      })
    }
    const exportedAt = new Date().toISOString()
    const path = out._tag === "Some" ? out.value : defaultArchiveName(exportedAt)
    const items = yield* session(
      Effect.gen(function* () {
        const list = yield* listConversations({ limit: all ? limit : 200, unreadOnly: false })
        // Exact id/name only, like delete and send: a partial name never picks an archive target.
        const picked = all
          ? list
          : yield* Effect.forEach(conversations, (q) => pickConversation(q, list, true))
        const unique = picked.filter((c, i) => picked.findIndex((o) => o.id === c.id) === i)
        return yield* readForExport(unique, messages)
      }),
    )
    yield* writeArchive(path, exportedAt, items)
    const summary = {
      path,
      conversations: items.length,
      messages: items.reduce((n, i) => n + i.messages.length, 0),
    }
    yield* print(
      r,
      summary,
      (s) =>
        `Exported ${s.conversations} conversation${s.conversations === 1 ? "" : "s"} (${s.messages} messages) to ${s.path}`,
    )
  }),
).pipe(
  Command.withDescription(
    "Archive conversations as JSON (exact names/ids, or --all); creates a private new file",
  ),
)

const send = Command.make(
  "send",
  {
    conversation: Argument.String("conversation"),
    text: Argument.String("text"),
    yes: Flag.Boolean("yes").pipe(
      Flag.withDescription("Confirm: really send this exact text"),
      Flag.withDefault(false),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Only show what would be sent"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn(function* ({ conversation, text, yes, dryRun }) {
    yield* session(
      Effect.gen(function* () {
        const clean = cleanOutgoing(text)
        // Exact id/name only: a partial name must never choose the recipient.
        const c = yield* resolveConversation(conversation, true)
        const target = describeSend(c, clean)
        const decision = decideSend({ text: clean, yes, dryRun })
        switch (decision._tag) {
          case "Empty":
            return yield* new EmptyMessage()
          case "DryRun":
            return yield* Console.log(`Would send ${target}\nre-run with: --yes`)
          case "NeedYes":
            return yield* new SendNotConfirmed({ target })
          case "Proceed":
            yield* sendMessage(c, clean)
            yield* Console.log(`Sent ${target}`)
        }
      }),
    )
  }),
).pipe(
  Command.withDescription(
    "Send a text message to an exact conversation (needs --yes; try --dry-run first)",
  ),
)

/** Who a `gm new` argument means: a number as typed, or an exact name from the address book. */
const recipientOf = Effect.fnUntraced(function* (input: string) {
  const direct = normalizePhone(input)
  if (direct !== undefined) return { number: direct, name: undefined as string | undefined }
  if (contactsCommand === undefined) return yield* new InvalidPhoneNumber({ input })
  const { contacts: book } = yield* loadContacts(contactsCommand, defaultCountryCode)
  const resolved = resolveRecipient(book, input)
  switch (resolved._tag) {
    case "Number":
      return { number: resolved.number, name: undefined as string | undefined }
    case "Contact":
      return { number: resolved.number, name: resolved.name as string | undefined }
    case "Ambiguous":
      return yield* new AmbiguousContact({ name: resolved.name, numbers: resolved.numbers })
    case "Unknown":
      return yield* new ContactNotFound({ name: input })
  }
})

const newChat = Command.make(
  "new",
  {
    number: Argument.String("number-or-name"),
    text: Argument.String("text"),
    yes: Flag.Boolean("yes").pipe(
      Flag.withDescription("Confirm: really start this chat and send this exact text"),
      Flag.withDefault(false),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Only show what would be sent"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn(function* ({ number, text, yes, dryRun }) {
    // An international number (+49…) as typed, or the exact name of an address-book entry.
    const { number: phone, name } = yield* recipientOf(number)
    const clean = cleanOutgoing(text)
    const target = describeNewChat(phone, clean, name)
    const decision = decideSend({ text: clean, yes, dryRun })
    switch (decision._tag) {
      case "Empty":
        return yield* new EmptyMessage()
      case "DryRun":
        return yield* Console.log(`Would send ${target}\nre-run with: --yes`)
      case "NeedYes":
        return yield* new SendNotConfirmed({ target })
      case "Proceed":
        yield* session(sendToNumber(phone, clean))
        yield* Console.log(`Sent ${target}`)
    }
  }),
).pipe(
  Command.withDescription(
    "Start a new chat with a phone number (+49…) or an exact contact name and send a text (needs --yes; try --dry-run first)",
  ),
)

const contacts = Command.make(
  "contacts",
  {
    query: Argument.String("query").pipe(Argument.variadic()),
    complete: Flag.Boolean("complete").pipe(
      Flag.withDescription(
        "Shell completion output: value<TAB>description lines (names and numbers) for the query",
      ),
      Flag.withDefault(false),
    ),
  },
  Effect.fn(function* ({ query, complete }) {
    const r = yield* root
    if (contactsCommand === undefined) return yield* new ContactsNotConfigured()
    const parsed = yield* loadContacts(contactsCommand, defaultCountryCode)
    const q = query.join(" ")
    if (complete) {
      const entries = completionEntries(parsed.contacts, q)
      if (entries.length > 0) yield* Console.log(formatCompletionEntries(entries))
      return
    }
    const matches = q.trim() !== "" ? searchContacts(parsed.contacts, q) : parsed.contacts
    if (parsed.skipped > 0) {
      yield* Console.error(`gm: skipped ${parsed.skipped} contact line(s) without a usable number`)
    }
    yield* print(r, matches, formatContacts)
  }),
).pipe(
  Command.withDescription(
    "Look names up in your address book (the configured contactsCommand); prints name<TAB>number",
  ),
)

const tui = Command.make(
  "tui",
  {
    sort: Flag.ChoiceWithValue("sort", sortChoices).pipe(
      Flag.withDescription(
        "Initial order of the conversation list (change live with o/O): " +
          "newest (default), oldest, name, name-desc",
      ),
      Flag.withDefault(defaultSort),
    ),
    limit: Flag.Int("limit").pipe(
      Flag.withDescription("How many conversations to load into the list"),
      Flag.withDefault(200),
    ),
  },
  Effect.fn(function* ({ limit, sort }) {
    const r = yield* root
    const { runTui } = yield* Effect.promise(() => import("./tui/run.js"))
    // The address book is optional, but a configured command that fails stops the TUI up front.
    const book =
      contactsCommand === undefined
        ? []
        : (yield* loadContacts(contactsCommand, defaultCountryCode)).contacts
    const o = yield* browserOptions(r)
    yield* runTui(o, r.debug, limit, sort, book)
  }),
).pipe(Command.withDescription("Interactive terminal UI with vim-style keybindings"))

root.pipe(
  Command.withSubcommands([
    login,
    serve,
    stop,
    inspect,
    doctor,
    list,
    read,
    find,
    del,
    send,
    newChat,
    exportCommand,
    contacts,
    tui,
  ]),
  Command.run({ version: "0.1.3" }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
)
