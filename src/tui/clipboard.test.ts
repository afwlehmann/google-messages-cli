import { describe, expect, it } from "vitest"
import { clipboardCommands, osc52 } from "./clipboard.js"

describe("osc52", () => {
  it("wraps base64 text in the clipboard escape sequence", () => {
    expect(osc52("héllo")).toBe(`\x1b]52;c;${Buffer.from("héllo").toString("base64")}\x07`)
  })
})

describe("clipboardCommands", () => {
  it("picks the native tool per platform", () => {
    expect(clipboardCommands("darwin")).toEqual([["pbcopy", []]])
    expect(clipboardCommands("win32")).toEqual([["clip", []]])
    expect(clipboardCommands("linux").map(([c]) => c)).toEqual(["wl-copy", "xclip", "xsel"])
  })
})
