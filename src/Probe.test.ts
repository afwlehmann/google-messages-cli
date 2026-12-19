import { describe, expect, it } from "vitest"
import { redactLabel } from "./Probe.js"

describe("redactLabel", () => {
  it("keeps single-word labels and cuts longer ones after the first word", () => {
    expect(redactLabel("Delete")).toBe("Delete")
    expect(redactLabel("  Block Alice Cooper ")).toBe("Block …")
    expect(redactLabel("   ")).toBe("")
  })
})
