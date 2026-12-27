import { describe, expect, it } from "vitest"
import { redactUiLabel } from "./Redact.js"

describe("redactUiLabel", () => {
  it("keeps empty labels empty", () => {
    expect(redactUiLabel("")).toBe("")
    expect(redactUiLabel("   ")).toBe("")
  })

  it("keeps a known action word, with a placeholder for the rest", () => {
    expect(redactUiLabel("Delete")).toBe("Delete")
    expect(redactUiLabel("More options for Alice")).toBe("More …")
    expect(redactUiLabel("  Block   Alice  ")).toBe("Block …")
    expect(redactUiLabel("delete message")).toBe("delete …")
  })

  it("replaces anything that could be a name with a placeholder", () => {
    expect(redactUiLabel("Alice")).toBe("…")
    expect(redactUiLabel("Alice Test")).toBe("…")
    expect(redactUiLabel("bob@example.com")).toBe("…")
  })
})
