import { describe, expect, it } from "vitest"
import { redactLabel } from "./Probe.js"

describe("redactLabel", () => {
  it("keeps an allowlisted single word", () => {
    expect(redactLabel("Delete")).toBe("Delete")
    expect(redactLabel("  Search ")).toBe("Search")
  })

  it("cuts an allowlisted first word with more text after the first word", () => {
    expect(redactLabel("More options for Alice")).toBe("More …")
    expect(redactLabel("  Block Alice Cooper ")).toBe("Block …")
  })

  it("replaces an unknown first word (a bare name) with a placeholder", () => {
    expect(redactLabel("Alice Cooper")).toBe("…")
    expect(redactLabel("Frieda")).toBe("…")
  })

  it("keeps an empty label empty", () => {
    expect(redactLabel("")).toBe("")
    expect(redactLabel("   ")).toBe("")
  })
})
