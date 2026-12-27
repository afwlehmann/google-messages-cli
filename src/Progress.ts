import { Effect } from "effect"
import { fit } from "./tui/fit.js"
import { spinnerFrame } from "./tui/spinner.js"

/**
 * Progress feedback for the slow browser phases (start-up, session waits): one in-place line
 * on stderr — a spinner frame plus the message — ONLY when stderr is an interactive terminal.
 * Piped output stays clean (no progress lines at all), stdout (`--json`) is never touched, and
 * the TUI draws its own spinner in its status line. The in-place line is truncated to the
 * terminal width: an untruncated line would wrap on every tick and flood the terminal.
 */

/** Where the progress line is written (stderr in production; a capture sink in tests). */
export type ProgressSink = (text: string) => void

/** Erases the in-place spinner line (emitted only when the sink is a terminal). */
export const CLEAR_SPINNER = "\r\x1b[K"

/** The drawn line for one tick: spinner frame + message, truncated to `width` cells (pure). */
export const progressLine = (
  message: string,
  tick: number,
  width = Number.POSITIVE_INFINITY,
): string => `${spinnerFrame(tick)} ${fit(message, width - 2)}`

/** Handle of a running in-place spinner; `stop` removes the line. */
export interface Spinner {
  readonly stop: () => void
}

/**
 * Start an in-place spinner on `sink`; the first frame is drawn synchronously, then the line
 * is redrawn every `tickMs`. The sink receives terminal control characters (CR, cursor erase).
 * `width` (terminal columns) truncates the line so it never wraps.
 */
export const startSpinner = (
  sink: ProgressSink,
  message: string,
  tickMs: number,
  width = Number.POSITIVE_INFINITY,
): Spinner => {
  let tick = 0
  sink(`\r${progressLine(message, tick, width)}`)
  const interval = setInterval(() => {
    tick += 1
    sink(`\r${progressLine(message, tick, width)}`)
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
  /** In-place spinner; only true for an interactive stderr (never for piped output). */
  readonly spinner: boolean
  /** Terminal width in cells for truncating the spinner line; untruncated when absent. */
  readonly width?: number
  /** Spinner tick interval; injected for tests, 100 ms in production. */
  readonly tickMs?: number
}

/**
 * Run `self`, showing `message` as an in-place spinner line for its duration when the sink is
 * an interactive terminal, and running `self` unchanged otherwise. The line is removed when
 * the phase ends — successfully, with an error, or on interruption.
 */
export const withProgress = <A, E, R>(
  message: string,
  self: Effect.Effect<A, E, R>,
  o: ProgressOptions,
): Effect.Effect<A, E, R> =>
  o.spinner
    ? Effect.acquireUseRelease(
        Effect.sync(() => startSpinner(o.sink, message, o.tickMs ?? 100, o.width)),
        () => self,
        (spinner) => Effect.sync(() => spinner.stop()),
      )
    : self
