import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import {
  CLEAR_SPINNER,
  progressLine,
  startSpinner,
  withProgress,
  type ProgressSink,
} from "./Progress.js"
import { fit } from "./tui/fit.js"
import { SPINNER_FRAMES } from "./tui/spinner.js"

/** A sink that records everything written to it. */
const recording = (): { sink: ProgressSink; lines: string[] } => {
  const lines: string[] = []
  return { lines, sink: (text) => lines.push(text) }
}

describe("progressLine", () => {
  it("draws the spinner frame in front of the message", () => {
    expect(progressLine("Waiting…", 0)).toBe(`${SPINNER_FRAMES[0]} Waiting…`)
    expect(progressLine("Waiting…", 3)).toBe(`${SPINNER_FRAMES[3]} Waiting…`)
  })

  it("wraps the frames with a negative tick", () => {
    expect(progressLine("Waiting…", -1)).toBe(progressLine("Waiting…", SPINNER_FRAMES.length - 1))
  })

  it("truncates the message to the given width (frame + space + text fit the line)", () => {
    const message = "A message that is far too long for the line"
    const line = progressLine(message, 0, 20)
    expect(line).toBe(`${SPINNER_FRAMES[0]} ${fit(message, 18)}`)
    expect(line.length).toBeLessThanOrEqual(20)
  })

  it("never truncates without a width", () => {
    expect(progressLine("A message that is far too long for the line", 0)).toBe(
      `${SPINNER_FRAMES[0]} A message that is far too long for the line`,
    )
  })
})

describe("startSpinner", () => {
  it("draws the first frame synchronously and erases the line on stop", () => {
    const { sink, lines } = recording()
    const spinner = startSpinner(sink, "Waiting…", 1_000_000)
    expect(lines).toEqual([`\r${progressLine("Waiting…", 0)}`])
    spinner.stop()
    expect(lines).toEqual([`\r${progressLine("Waiting…", 0)}`, CLEAR_SPINNER])
  })

  it("truncates every redraw to the terminal width", () => {
    const { sink, lines } = recording()
    const message = "A message that is far too long for the line"
    const spinner = startSpinner(sink, message, 1_000_000, 20)
    expect(lines).toEqual([`\r${progressLine(message, 0, 20)}`])
    spinner.stop()
    expect(lines.at(-1)).toBe(CLEAR_SPINNER)
  })

  it("advances the frame on every tick", async () => {
    const { sink, lines } = recording()
    const spinner = startSpinner(sink, "Waiting…", 1)
    await new Promise((resolve) => setTimeout(resolve, 5))
    spinner.stop()
    expect(lines[0]).toBe(`\r${progressLine("Waiting…", 0)}`)
    expect(lines[1]).toBe(`\r${progressLine("Waiting…", 1)}`)
    expect(lines.at(-1)).toBe(CLEAR_SPINNER)
  })
})

describe("withProgress", () => {
  it("writes nothing for a non-terminal sink and passes the value through", async () => {
    const { sink, lines } = recording()
    const value = await Effect.runPromise(
      withProgress("Starting Chromium", Effect.succeed(42), { sink, spinner: false }),
    )
    expect(value).toBe(42)
    expect(lines).toEqual([])
  })

  it("fails the effect through untouched for a non-terminal sink", async () => {
    const { sink, lines } = recording()
    const failure = await Effect.runPromise(
      Effect.flip(withProgress("Starting Chromium", Effect.fail("boom"), { sink, spinner: false })),
    )
    expect(failure).toBe("boom")
    expect(lines).toEqual([])
  })

  it("draws and clears a spinner for a terminal sink", async () => {
    const { sink, lines } = recording()
    await Effect.runPromise(
      withProgress("Waiting…", Effect.succeed(undefined), {
        sink,
        spinner: true,
        tickMs: 1_000_000,
      }),
    )
    expect(lines).toEqual([`\r${progressLine("Waiting…", 0)}`, CLEAR_SPINNER])
  })

  it("clears the spinner line when the effect fails", async () => {
    const { sink, lines } = recording()
    await Effect.runPromise(
      Effect.flip(
        withProgress("Waiting…", Effect.fail("boom"), { sink, spinner: true, tickMs: 1_000_000 }),
      ),
    )
    expect(lines).toEqual([`\r${progressLine("Waiting…", 0)}`, CLEAR_SPINNER])
  })
})
