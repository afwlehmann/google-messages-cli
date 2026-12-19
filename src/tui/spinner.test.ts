import { describe, expect, it } from "vitest"
import { SPINNER_FRAMES, spinnerFrame } from "./spinner.js"

describe("spinnerFrame", () => {
  it("cycles through all frames and wraps", () => {
    expect(SPINNER_FRAMES.map((_, i) => spinnerFrame(i))).toEqual([...SPINNER_FRAMES])
    expect(spinnerFrame(SPINNER_FRAMES.length)).toBe(spinnerFrame(0))
  })

  it("tolerates negative ticks", () => {
    expect(SPINNER_FRAMES).toContain(spinnerFrame(-3))
  })
})
