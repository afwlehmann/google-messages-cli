import { Effect, Layer, ManagedRuntime } from "effect"
import { debugLayer, formatLog, logColor, pushLog } from "../DebugLog.js"
import { Box, render, Text, useApp, useInput } from "ink"
import type { Contact } from "../Contacts.js"
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react"
import { Browser, type BrowserOptions } from "../Browser.js"
import { listConversations } from "../Conversations.js"
import { Conversation } from "../Domain.js"
import { resolve } from "node:path"
import { defaultArchiveName } from "../Archive.js"
import { ALL_MESSAGES, readForExport, writeArchive } from "../Export.js"
import {
  deleteConversation,
  deleteMessage,
  findMessages,
  readMessages,
  sendMessage,
  sendToNumber,
} from "../Messages.js"
import { fit, textWidth } from "./fit.js"
import { copyToClipboard } from "./clipboard.js"
import { inLogPanel, layoutFor, type Layout } from "./layout.js"
import { isMouseReport, MOUSE_OFF, MOUSE_ON, parseClicks } from "./mouse.js"
import { describeSort, type Sort } from "./sort.js"
import { spinnerFrame } from "./spinner.js"
import {
  candidateContacts,
  initialState,
  numberPromptLine,
  update,
  type Action,
  type Cmd,
  type Key,
  type Reload,
  type State,
} from "./state.js"

type AppRuntime = ManagedRuntime.ManagedRuntime<Browser, unknown>

/** First index of a `size`-high window that keeps `cursor` visible. */
export const windowStart = (cursor: number, length: number, size: number): number =>
  Math.max(0, Math.min(cursor - Math.floor(size / 2), length - size))

const describe = (e: unknown): string =>
  typeof e === "object" && e !== null && "_tag" in e
    ? `${String(e._tag)}${"message" in e ? `: ${String(e.message)}` : ""}`
    : String(e)

/** Interpret one command against the Effect runtime, always yielding an Action. */
/**
 * Run `step` over `items` strictly in order and stop at the first failure (fail fast: never
 * keep deleting after something went wrong). Partial progress is reported and the list refreshed.
 */
const batch = async <T,>(
  items: ReadonlyArray<T>,
  step: (item: T) => Promise<unknown>,
  noun: string,
  reload: Reload,
  onStepDone: (item: T) => void = () => undefined,
): Promise<Action> => {
  const done = await items
    .reduce<Promise<number>>(
      (prev, item) => prev.then(async (n) => (await step(item), onStepDone(item), n + 1)),
      Promise.resolve(0),
    )
    .catch((e: unknown) => e)
  return typeof done === "number"
    ? { _tag: "Deleted", what: `${done} ${noun}${done === 1 ? "" : "s"}`, reload }
    : { _tag: "Failed", message: describe(done), reload }
}

const interpret = async (
  runtime: AppRuntime,
  cmd: Cmd,
  limit: number,
  emit: (action: Action) => void,
): Promise<Action | undefined> => {
  try {
    switch (cmd._tag) {
      case "Quit":
        return undefined
      case "LoadConversations":
        return {
          _tag: "ConversationsLoaded",
          items: await runtime.runPromise(listConversations({ limit, unreadOnly: false })),
        }
      case "LoadMessages":
        return {
          _tag: "MessagesLoaded",
          items: await runtime.runPromise(readMessages(cmd.conversation, 100)),
        }
      case "Find": {
        const hits = await runtime.runPromise(findMessages(cmd.query, undefined))
        return {
          _tag: "ConversationsLoaded",
          items: hits.map(
            (h) =>
              new Conversation({
                id: h.conversationId,
                name: h.conversationName,
                snippet: h.snippet,
                timestamp: h.timestamp,
                unread: false,
              }),
          ),
        }
      }
      case "Send":
        try {
          await runtime.runPromise(sendMessage(cmd.conversation, cmd.text))
          return { _tag: "Sent", to: cmd.conversation.name, reload: cmd.reload }
        } catch (e) {
          // The message may have gone out even if it could not be verified: re-read the thread.
          return { _tag: "Failed", message: describe(e), reload: cmd.reload }
        }
      case "SendNew":
        try {
          await runtime.runPromise(sendToNumber(cmd.number, cmd.text))
          return { _tag: "Sent", to: cmd.number, reload: "conversations" }
        } catch (e) {
          // Possibly sent although unverified: re-read the list, the new chat would show there.
          return { _tag: "Failed", message: describe(e), reload: "conversations" }
        }
      case "Export": {
        // The clock and the working directory are read here, at the edge.
        const exportedAt = new Date().toISOString()
        const path = resolve(defaultArchiveName(exportedAt))
        const items = await runtime.runPromise(readForExport(cmd.conversations, ALL_MESSAGES))
        await runtime.runPromise(writeArchive(path, exportedAt, items))
        return {
          _tag: "Exported",
          path,
          conversations: items.length,
          messages: items.reduce((n, i) => n + i.messages.length, 0),
        }
      }
      case "DeleteConversations":
        return batch(
          cmd.conversations,
          (c) => runtime.runPromise(deleteConversation(c)),
          "conversation",
          "conversations",
          (c) => emit({ _tag: "ConversationRemoved", id: c.id }),
        )
      case "DeleteMessages":
        return batch(
          cmd.targets,
          (t) => runtime.runPromise(deleteMessage(cmd.conversation, t.index, t.expect)),
          "message",
          cmd.conversation,
        )
    }
  } catch (e) {
    return { _tag: "Failed", message: describe(e) }
  }
}

/** Log lines kept in memory (and copied to the clipboard); the panel shows the newest that fit. */
const LOG_BUFFER = 500

/** Current terminal size, kept up to date on resize (the view shell is the edge of the program). */
const useTerminalSize = (): { readonly rows: number; readonly columns: number } => {
  const stdout = process.stdout
  const read = () => ({ rows: stdout.rows ?? 24, columns: stdout.columns ?? 80 })
  const [size, setSize] = useState(read)
  useEffect(() => {
    const onResize = () => setSize(read())
    stdout.on("resize", onResize)
    return () => void stdout.off("resize", onResize)
  }, [stdout])
  return size
}

/** Receives log lines from the Effect logger; the App points it at its React state. */
type LogSink = { current: (line: string) => void }

const App = ({
  runtime,
  debug,
  limit,
  sort,
  contacts,
  sink,
}: {
  readonly runtime: AppRuntime
  readonly debug: boolean
  /** How many conversations to load into the list. */
  readonly limit: number
  /** Initial ordering of the conversation list. */
  readonly sort: Sort
  /** The user's address book for completing the recipient of a new chat. */
  readonly contacts: ReadonlyArray<Contact>
  readonly sink: LogSink
}): ReactElement => {
  const { exit } = useApp()
  const size = useTerminalSize()
  const layout = layoutFor(size.rows, size.columns, debug)
  const pageSize = layout.pageSize
  const [state, setState] = useState<State>(() => ({ ...initialState, sort, contacts }))
  const [logs, setLogs] = useState<ReadonlyArray<string>>([])
  const logsRef = useRef<ReadonlyArray<string>>([])
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const stateRef = useRef<State>({ ...initialState, sort, contacts })
  // All browser work shares ONE page, so commands must run strictly one after the other:
  // concurrent deletes would fight over the same menu and confirm dialog.
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const addLog = useCallback((line: string): void => {
    logsRef.current = pushLog(logsRef.current, line, LOG_BUFFER)
    setLogs(logsRef.current)
  }, [])

  useEffect(() => {
    sink.current = addLog
  }, [sink, addLog])

  const copyLogs = useCallback((): void => {
    const text = logsRef.current.join("\n")
    void copyToClipboard(text).then((how) =>
      addLog(
        formatLog(
          new Date(),
          "info",
          `copied ${logsRef.current.length} log lines to the clipboard (${how})`,
        ),
      ),
    )
  }, [addLog])

  // Click on the log panel = copy the logs. Mouse reporting is only on with --debug.
  useEffect(() => {
    if (!debug) return undefined
    const onData = (chunk: Buffer): void => {
      if (parseClicks(chunk.toString("utf8")).some((c) => inLogPanel(layoutRef.current, c.y)))
        copyLogs()
    }
    process.stdin.on("data", onData)
    return () => void process.stdin.off("data", onData)
  }, [debug, copyLogs])

  const dispatch = useCallback(
    (action: Action): void => {
      const [next, cmds] = update(stateRef.current, action)
      stateRef.current = next
      setState(next)
      if (action._tag === "Failed") addLog(formatLog(new Date(), "error", action.message))
      cmds.forEach((cmd) => {
        if (cmd._tag === "Quit") return exit()
        queue.current = queue.current.then(() =>
          interpret(runtime, cmd, limit, dispatch).then((a) =>
            a === undefined ? undefined : dispatch(a),
          ),
        )
      })
    },
    [runtime, exit, limit, addLog],
  )

  useEffect(() => {
    queue.current = queue.current.then(() =>
      interpret(runtime, { _tag: "LoadConversations" }, limit, dispatch).then((a) =>
        a === undefined ? undefined : dispatch(a),
      ),
    )
  }, [runtime, dispatch, limit])

  useInput((input, k) => {
    if (isMouseReport(input)) return // handled by the stdin listener above, never typing
    if (debug && input === "Y" && stateRef.current.mode === "normal") return copyLogs()
    const key: Key = {
      input,
      ctrl: k.ctrl,
      escape: k.escape,
      return: k.return,
      tab: k.tab,
      backspace: k.backspace || k.delete,
      up: k.upArrow,
      down: k.downArrow,
      left: k.leftArrow,
      right: k.rightArrow,
    }
    dispatch({ _tag: "Key", key, pageSize })
  })

  return <View state={state} layout={layout} logs={debug ? logs : undefined} />
}

/** Ticks every 80 ms while `active`; drives the spinner without touching the reducer. */
const useTick = (active: boolean): number => {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!active) return undefined
    const id = setInterval(() => setTick((t) => t + 1), 80)
    return () => clearInterval(id)
  }, [active])
  return tick
}

/** The whole TUI screen; exported for the synthetic-data screenshot harness (`tests/screenshot`). */
export const View = ({
  state,
  layout,
  logs,
}: {
  readonly state: State
  readonly layout: Layout
  /** `undefined` = debug off (no panel). */
  readonly logs: ReadonlyArray<string> | undefined
}) => {
  const tick = useTick(state.loading)
  const { columns, pageSize, paneRows } = layout
  // Rows are cut to the pane's inner width ourselves (terminal cells, wide characters counted):
  // relying on the layout engine let long names push through the right border.
  const leftOuter = Math.floor(columns * 0.4)
  const leftInner = leftOuter - 2
  const rightInner = columns - leftOuter - 2
  // Exactly one blank cell at each end of a row: the marker column on the left (✓ / ● / blank)
  // and one reserved cell on the right.
  const room = leftInner - 2
  const listStart = windowStart(state.listCursor, state.conversations.length, pageSize)
  const msgStart = windowStart(state.messageCursor, state.messages.length, pageSize)
  // While the new chat prompt is open, the right pane is the always-visible candidate list.
  const candidates = candidateContacts(state.contacts, state.input)
  const candidateStart = windowStart(state.pick ?? 0, candidates.length, pageSize)
  const bottom =
    state.mode === "search"
      ? `/${state.input}`
      : state.mode === "command"
        ? `:${state.input}`
        : state.mode === "new-number"
          ? numberPromptLine(state)
          : state.mode === "compose"
            ? `message> ${state.input}`
            : `${state.loading ? `${spinnerFrame(tick)} ` : ""}${state.status}`
  return (
    <Box flexDirection="column">
      {state.mode === "help" ? (
        <Help height={paneRows} />
      ) : (
        <Box>
          <Box
            flexDirection="column"
            width={leftOuter}
            height={paneRows}
            overflow="hidden"
            borderStyle="round"
            borderColor={state.pane === "list" ? "cyan" : "gray"}
          >
            {state.conversations.slice(listStart, listStart + pageSize).map((c, i) => (
              <Text
                key={c.id}
                inverse={listStart + i === state.listCursor}
                bold={c.unread}
                {...(state.deleting.includes(c.id) ? { color: "#ff8700" } : {})}
                wrap="truncate"
              >
                {state.deleting.includes(c.id)
                  ? "…"
                  : state.marked.includes(c.id)
                    ? "✓"
                    : c.unread
                      ? "●"
                      : " "}
                {fit(c.name, room)}
                <Text dimColor>
                  {room - textWidth(fit(c.name, room)) > 2
                    ? ` ${fit(c.snippet, room - textWidth(fit(c.name, room)) - 1)}`
                    : ""}
                </Text>
              </Text>
            ))}
          </Box>
          <Box
            flexDirection="column"
            width={columns - leftOuter}
            height={paneRows}
            overflow="hidden"
            borderStyle="round"
            borderColor={state.mode === "new-number" || state.pane === "messages" ? "cyan" : "gray"}
          >
            {state.mode === "new-number" ? (
              candidates.length === 0 ? (
                <Text dimColor wrap="truncate">
                  {state.contacts.length === 0
                    ? "No address book configured"
                    : "No matching contact"}
                </Text>
              ) : (
                candidates.slice(candidateStart, candidateStart + pageSize).map((c, i) => (
                  <Text
                    key={`${c.number} ${c.name}`}
                    inverse={state.pick !== undefined && candidateStart + i === state.pick}
                    wrap="truncate"
                  >
                    {fit(`${c.name}  ${c.number}`, rightInner - 1)}
                  </Text>
                ))
              )
            ) : (
              state.messages.slice(msgStart, msgStart + pageSize).map((m, i) => (
                <Text
                  key={m.index}
                  inverse={state.pane === "messages" && msgStart + i === state.messageCursor}
                  {...(m.direction === "outgoing" ? { color: "green" } : {})}
                  wrap="truncate"
                >
                  {fit(
                    `${state.marked.includes(String(m.index)) ? "✓" : " "}${m.time} ${m.direction === "outgoing" ? "→" : "←"} ${m.text.replace(/\s+/g, " ")}`,
                    rightInner - 1,
                  )}
                </Text>
              ))
            )}
          </Box>
        </Box>
      )}
      <Box width={columns} justifyContent="space-between">
        <Text
          {...(state.mode === "confirm-delete" || state.mode === "confirm-send"
            ? { color: "red" }
            : {})}
          wrap="truncate"
        >
          {bottom}
        </Text>
        <Text dimColor>
          {state.mode === "new-number" ? "" : ` sort: ${describeSort(state.sort)} `}
        </Text>
      </Box>
      {logs === undefined ? null : (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor="gray"
          height={layout.debugRows}
        >
          {logs.slice(-layout.debugLines).map((l, i) => {
            const color = logColor(l)
            return (
              <Text
                key={i}
                {...(color === undefined ? { dimColor: true } : { color })}
                wrap="truncate"
              >
                {fit(l, columns - 2)}
              </Text>
            )
          })}
        </Box>
      )}
    </Box>
  )
}

const Help = ({ height }: { readonly height: number }) => (
  <Box flexDirection="column" borderStyle="round" paddingX={1} height={height}>
    <Text bold>Keys</Text>
    <Text>j/k ↓/↑ move · gg/G top/bottom · Ctrl-d/Ctrl-u half page</Text>
    <Text>l/Enter open · h/Esc back · Tab switch pane</Text>
    <Text>/ search (Enter runs, n/N next/prev) · r refresh</Text>
    <Text>Space mark/unmark (multi-select) · Esc clears marks</Text>
    <Text>o sort (mutt style): od date, on name · O reverses: Od oldest first, On name Z–A</Text>
    <Text>
      dd delete marked, else current (confirm with y) · : command (:q :find x :delete :refresh)
    </Text>
    <Text>R reply: write into the conversation (Enter shows the exact text, only y sends it)</Text>
    <Text>
      i new chat: phone number like +491701234567, or a name from your address book (the candidate
      list is on the right, Tab picks a contact), then the message, as with R
    </Text>
    <Text>
      e export marked, else current conversation as JSON · E export all listed (new file in the
      current directory, never overwrites)
    </Text>
    <Text>? help · q quit</Text>
    <Text bold>With --debug</Text>
    <Text>The log panel under the status line shows what the tool is doing.</Text>
    <Text>
      Click on it (or press Y) to copy ALL logs to the clipboard, e.g. to paste into a bug
    </Text>
    <Text>report. Logs contain steps, selectors and timings, never message text or names.</Text>
    <Text>Mouse reporting is on, so use Shift+drag (Option+drag in iTerm2) to select text.</Text>
  </Box>
)

/** Start the interactive UI; resolves when the user quits. */
export const runTui = (
  options: BrowserOptions,
  debug: boolean,
  limit: number,
  sort: Sort,
  contacts: ReadonlyArray<Contact>,
) =>
  Effect.promise(async () => {
    const sink: LogSink = { current: () => undefined }
    // The TUI draws its own spinner in the status line: never write progress to stderr here.
    const browser = Browser.layer({ ...options, progress: false })
    const runtime = ManagedRuntime.make(
      debug ? browser.pipe(Layer.provideMerge(debugLayer((l) => sink.current(l)))) : browser,
    )
    // Full-screen: switch to the alternate screen (cleared, previous output restored on exit).
    const fullScreen = process.stdout.isTTY
    if (fullScreen) process.stdout.write("\x1b[?1049h\x1b[2J\x1b[H")
    if (fullScreen && debug) process.stdout.write(MOUSE_ON)
    try {
      const app = render(
        <App
          runtime={runtime}
          debug={debug}
          limit={limit}
          sort={sort}
          contacts={contacts}
          sink={sink}
        />,
      )
      await app.waitUntilExit()
    } finally {
      if (fullScreen && debug) process.stdout.write(MOUSE_OFF)
      if (fullScreen) process.stdout.write("\x1b[?1049l")
      await runtime.dispose()
    }
  })
