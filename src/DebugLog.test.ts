import { describe, expect, it } from "vitest"
import { formatLog, logColor, pushLog } from "./DebugLog.js"

describe("pushLog", () => {
  it("keeps only the newest lines", () => {
    expect(pushLog(["a", "b", "c"], "d", 3)).toEqual(["b", "c", "d"])
    expect(pushLog([], "a", 3)).toEqual(["a"])
  })
})

describe("formatLog", () => {
  const date = new Date("2026-12-19T12:34:56.789Z")

  it("prefixes time and padded level", () => {
    expect(formatLog(date, "Debug", ["step", "open search"])).toBe(
      "12:34:56.789 DEBUG step open search",
    )
  })

  it("accepts a bare message and serialises non-strings", () => {
    expect(formatLog(date, "Info", { n: 2 })).toBe('12:34:56.789 INFO  {"n":2}')
  })
})

describe("logColor", () => {
  const date = new Date("2026-12-19T12:34:56.789Z")
  it("colours errors red and warnings yellow, based on the formatted level", () => {
    expect(logColor(formatLog(date, "Error", "boom"))).toBe("red")
    expect(logColor(formatLog(date, "Warn", "hmm"))).toBe("yellow")
    expect(logColor(formatLog(date, "Debug", "ok"))).toBeUndefined()
  })

  it("is not fooled by the word ERROR inside a message", () => {
    expect(logColor(formatLog(date, "Debug", "ERROR in text"))).toBeUndefined()
  })
})
