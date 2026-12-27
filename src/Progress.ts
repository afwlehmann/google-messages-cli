import { Effect } from "effect"
import { spinnerFrame } from "./tui/spinner.js"

/**
 * Progress feedback for the slow browser phases (start-up, session waits): one in-place line
 * on stderr — a spinner frame plus the message on a terminal, one plain line when the output
 * is piped. Always stderr, so stdout (`--json`) stays clean, and never inside the TUI (it
 * draws its own spinner in its status line).
 */

/** Where the progress line is written (stderr in production; a capture sink in tests). */
export type ProgressSink = (text: string) => void

/** Erases the in-place spinner line (emitted only when the sink is a terminal). */
export const CLEAR_SPINNER = "\r\x1b[K"

/** The drawn line for one tick: spinner frame + message. Pure. */
export const progressLine = (message: string, tick: number): string =>
  `${spinnerFrame(tick)} ${message}`

/** The one line a non-terminal sink gets when the phase starts. Pure (no double ellipsis). */
export const plainLine = (message: string): string =>
  message.endsWith("…") ? message : `${message}…`

/** Handle of a running in-place spinner; `stop` removes the line. */
export interface Spinner {
  readonly stop: () => void
}

/**
 * Start an in-place spinner on `sink`; the first frame is drawn synchronously, then the line
 * is redrawn every `tickMs`. The sink receives terminal control characters (CR, cursor erase).
 */
export const startSpinner = (sink: ProgressSink, message: string, tickMs: number): Spinner => {
  let tick = 0
  sink(`\r${progressLine(message, tick)}`)
  const interval = setInterval(() => {
    tick += 1
    sink(`\r${progressLine(message, tick)}`)
  }, tickMs)
  return {
    stop: () => {
      clearInterval(interval)
      sink(CLEAR_SPINNER)
    },
  }
}

export interface ProgressOptions {
  readonly sink: ProgressSink
  /** In-place spinner (a terminal); `false` draws one plain line instead. */
  readonly spinner: boolean
  /** Spinner tick interval; injected for tests, 100 ms in production. */
  readonly tickMs?: number
}

/**
 * Run `self`, showing `message` as a progress line for its duration. The line is removed when
 * the phase ends — successfully, with an error, or on interruption.
 */
export const withProgress = <A, E, R>(
  message: string,
  self: Effect.Effect<A, E, R>,
  o: ProgressOptions,
): Effect.Effect<A, E, R> =>
  o.spinner
    ? Effect.acquireUseRelease(
        Effect.sync(() => startSpinner(o.sink, message, o.tickMs ?? 100)),
        () => self,
        (spinner) => Effect.sync(() => spinner.stop()),
      )
    : Effect.acquireUseRelease(
        Effect.sync(() => o.sink(`${plainLine(message)}\n`)),
        () => self,
        () => Effect.sync(() => undefined),
      )
