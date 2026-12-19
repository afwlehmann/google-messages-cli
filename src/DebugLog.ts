import { Layer, Logger, References } from "effect"

/**
 * `--debug` logging. Entries describe WHAT the tool is doing (steps, selectors, counts, timings),
 * never message text or contact names: log call sites must only pass structural information.
 */

/** Append `entry`, keeping only the newest `max` lines. */
export const pushLog = (
  lines: ReadonlyArray<string>,
  entry: string,
  max: number,
): ReadonlyArray<string> => [...lines, entry].slice(-max)

/** `HH:MM:SS.mmm LEVEL message` from a log call's parts (no ambient clock: `date` is passed in). */
export const formatLog = (date: Date, level: string, message: unknown): string => {
  const parts = Array.isArray(message) ? message : [message]
  const text = parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(" ")
  return `${date.toISOString().slice(11, 23)} ${level.toUpperCase().padEnd(5)} ${text}`
}

/** Display colour for a formatted log line: errors red, warnings yellow, the rest default. */
export const logColor = (line: string): "red" | "yellow" | undefined => {
  const level = line.slice(13, 18).trim()
  return level === "ERROR" || level === "FATAL" ? "red" : level === "WARN" ? "yellow" : undefined
}

/** Route every log entry (debug level and above) to `sink`. */
export const debugLayer = (sink: (line: string) => void): Layer.Layer<never> =>
  Layer.merge(
    Logger.layer([
      Logger.make(({ date, logLevel, message }) => sink(formatLog(date, logLevel, message))),
    ]),
    Layer.succeed(References.MinimumLogLevel, "Debug"),
  )

/** Debug output for plain CLI commands: stderr, so `--json` on stdout stays clean. */
export const stderrDebugLayer: Layer.Layer<never> = debugLayer((line) =>
  process.stderr.write(`${line}\n`),
)
