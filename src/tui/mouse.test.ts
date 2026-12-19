import { describe, expect, it } from "vitest"
import { isMouseReport, parseClicks } from "./mouse.js"

describe("parseClicks", () => {
  it("reads left-button presses", () => {
    expect(parseClicks("\x1b[<0;12;34M")).toEqual([{ x: 12, y: 34 }])
    expect(parseClicks("\x1b[<0;1;2M\x1b[<0;3;4M")).toEqual([
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ])
  })

  it("ignores releases, other buttons, wheel and typing", () => {
    expect(parseClicks("\x1b[<0;12;34m")).toEqual([])
    expect(parseClicks("\x1b[<2;12;34M")).toEqual([])
    expect(parseClicks("\x1b[<64;12;34M")).toEqual([])
    expect(parseClicks("jk")).toEqual([])
  })
})

describe("isMouseReport", () => {
  it("recognises reports with or without the leading escape", () => {
    expect(isMouseReport("\x1b[<0;12;34M")).toBe(true)
    expect(isMouseReport("[<0;12;34m")).toBe(true)
    expect(isMouseReport("j")).toBe(false)
    expect(isMouseReport("[")).toBe(false)
  })
})
