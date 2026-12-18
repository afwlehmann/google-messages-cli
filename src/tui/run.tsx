import { Effect, ManagedRuntime } from "effect"
import { Box, render, Text, useApp, useInput } from "ink"
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react"
import { Browser, type BrowserOptions } from "../Browser.js"
import { listConversations } from "../Conversations.js"
import { Conversation } from "../Domain.js"
import { deleteConversation, deleteMessage, findMessages, readMessages } from "../Messages.js"
import { initialState, update, type Action, type Cmd, type Key, type State } from "./state.js"

type AppRuntime = ManagedRuntime.ManagedRuntime<Browser, unknown>

/** First index of a `size`-high window that keeps `cursor` visible. */
export const windowStart = (cursor: number, length: number, size: number): number =>
  Math.max(0, Math.min(cursor - Math.floor(size / 2), length - size))

const describe = (e: unknown): string =>
  typeof e === "object" && e !== null && "_tag" in e
    ? `${String(e._tag)}${"message" in e ? `: ${String(e.message)}` : ""}`
    : String(e)

/** Interpret one command against the Effect runtime, always yielding an Action. */
const interpret = async (runtime: AppRuntime, cmd: Cmd): Promise<Action | undefined> => {
  try {
    switch (cmd._tag) {
      case "Quit":
        return undefined
      case "LoadConversations":
        return {
          _tag: "ConversationsLoaded",
          items: await runtime.runPromise(listConversations({ limit: 100, unreadOnly: false })),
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
      case "DeleteConversation":
        await runtime.runPromise(deleteConversation(cmd.conversation))
        return { _tag: "Deleted", what: cmd.conversation.name }
      case "DeleteMessage":
        await runtime.runPromise(deleteMessage(cmd.conversation, cmd.index, cmd.expect))
        return { _tag: "Deleted", what: `message #${cmd.index}` }
    }
  } catch (e) {
    return { _tag: "Failed", message: describe(e) }
  }
}

const App = ({ runtime }: { readonly runtime: AppRuntime }): ReactElement => {
  const { exit } = useApp()
  // view shell = edge of the program, so reading the terminal size here is fine
  const pageSize = Math.max(5, (process.stdout.rows ?? 24) - 4)
  const [state, setState] = useState<State>(initialState)
  const stateRef = useRef<State>(initialState)

  const dispatch = useCallback(
    (action: Action): void => {
      const [next, cmds] = update(stateRef.current, action)
      stateRef.current = next
      setState(next)
      cmds.forEach((cmd) => {
        if (cmd._tag === "Quit") return exit()
        void interpret(runtime, cmd).then((a) => (a === undefined ? undefined : dispatch(a)))
      })
    },
    [runtime, exit],
  )

  useEffect(() => {
    void interpret(runtime, { _tag: "LoadConversations" }).then((a) =>
      a === undefined ? undefined : dispatch(a),
    )
  }, [runtime, dispatch])

  useInput((input, k) => {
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

  return <View state={state} pageSize={pageSize} />
}

const View = ({ state, pageSize }: { readonly state: State; readonly pageSize: number }) => {
  const listStart = windowStart(state.listCursor, state.conversations.length, pageSize)
  const msgStart = windowStart(state.messageCursor, state.messages.length, pageSize)
  const bottom =
    state.mode === "search"
      ? `/${state.input}`
      : state.mode === "command"
        ? `:${state.input}`
        : `${state.loading ? "… " : ""}${state.status}`
  return (
    <Box flexDirection="column">
      {state.mode === "help" ? (
        <Help />
      ) : (
        <Box>
          <Box
            flexDirection="column"
            width="40%"
            borderStyle="round"
            borderColor={state.pane === "list" ? "cyan" : "gray"}
          >
            {state.conversations.slice(listStart, listStart + pageSize).map((c, i) => (
              <Text
                key={c.id}
                inverse={listStart + i === state.listCursor}
                bold={c.unread}
                wrap="truncate"
              >
                {c.unread ? "● " : "  "}
                {c.name} <Text dimColor>{c.snippet}</Text>
              </Text>
            ))}
          </Box>
          <Box
            flexDirection="column"
            flexGrow={1}
            borderStyle="round"
            borderColor={state.pane === "messages" ? "cyan" : "gray"}
          >
            {state.messages.slice(msgStart, msgStart + pageSize).map((m, i) => (
              <Text
                key={m.index}
                inverse={state.pane === "messages" && msgStart + i === state.messageCursor}
                {...(m.direction === "outgoing" ? { color: "green" } : {})}
                wrap="truncate"
              >
                [{m.index}] {m.direction === "outgoing" ? "→" : "←"} {m.text}
              </Text>
            ))}
          </Box>
        </Box>
      )}
      <Text {...(state.mode === "confirm-delete" ? { color: "red" } : {})}>{bottom}</Text>
    </Box>
  )
}

const Help = () => (
  <Box flexDirection="column" borderStyle="round" paddingX={1}>
    <Text bold>Keys</Text>
    <Text>j/k ↓/↑ move · gg/G top/bottom · Ctrl-d/Ctrl-u half page</Text>
    <Text>l/Enter open · h/Esc back · Tab switch pane</Text>
    <Text>/ search (Enter runs, n/N next/prev) · r refresh</Text>
    <Text>dd delete (confirm with y) · : command (:q :find x :delete :refresh)</Text>
    <Text>? help · q quit</Text>
  </Box>
)

/** Start the interactive UI; resolves when the user quits. */
export const runTui = (options: BrowserOptions) =>
  Effect.promise(async () => {
    const runtime = ManagedRuntime.make(Browser.layer(options))
    const app = render(<App runtime={runtime} />)
    await app.waitUntilExit()
    await runtime.dispose()
  })
