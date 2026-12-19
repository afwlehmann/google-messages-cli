import { describe, expect, it } from "vitest"
import { fit, textWidth } from "./fit.js"

describe("fit", () => {
  it("leaves short text alone", () => {
    expect(fit("hello", 10)).toBe("hello")
    expect(fit("hello", 5)).toBe("hello")
  })

  it("cuts long text to the width, ending in an ellipsis", () => {
    expect(fit("hello world", 8)).toBe("hello w…")
    expect(textWidth(fit("hello world", 8))).toBe(8)
  })

  it("counts wide characters as two cells", () => {
    expect(textWidth("日本")).toBe(4)
    expect(fit("日本語テキスト", 7)).toBe("日本語…")
    expect(textWidth(fit("😀😀😀😀", 5))).toBeLessThanOrEqual(5)
  })

  it("never splits a surrogate pair and handles tiny widths", () => {
    expect(fit("😀😀", 3)).toBe("😀…")
    expect(fit("abc", 0)).toBe("")
    expect(fit("abc", 1)).toBe("…")
  })
})
