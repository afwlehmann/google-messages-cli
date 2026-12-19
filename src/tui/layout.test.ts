import { describe, expect, it } from "vitest"
import { inLogPanel, layoutFor } from "./layout.js"

describe("inLogPanel", () => {
  it("hits only the rows of the debug panel (below the panes and the status line)", () => {
    const l = layoutFor(40, 120, true)
    expect(inLogPanel(l, l.paneRows + 1)).toBe(false) // status line
    expect(inLogPanel(l, l.paneRows + 2)).toBe(true)
    expect(inLogPanel(l, l.paneRows + 1 + l.debugRows)).toBe(true)
    expect(inLogPanel(l, l.paneRows + 2 + l.debugRows)).toBe(false)
    expect(inLogPanel(l, 1)).toBe(false)
  })

  it("never hits without --debug", () => {
    expect(inLogPanel(layoutFor(40, 120, false), 39)).toBe(false)
  })
})

describe("layoutFor", () => {
  it("gives the panes everything but the status line and one spare row", () => {
    const l = layoutFor(40, 120, false)
    expect(l).toMatchObject({ columns: 120, paneRows: 38, pageSize: 36, debugRows: 0 })
  })

  it("reserves room for the debug panel and still fits the terminal", () => {
    const l = layoutFor(40, 120, true)
    expect(l.debugRows).toBe(10)
    expect(l.debugLines).toBe(8)
    expect(l.paneRows + l.debugRows + 1).toBeLessThan(40) // panes + log + status < rows
  })

  it("shrinks the debug panel on short terminals", () => {
    const l = layoutFor(24, 80, true)
    expect(l.debugRows).toBe(8)
    expect(l.paneRows + l.debugRows + 1).toBeLessThan(24)
  })

  it("never goes below a usable minimum", () => {
    const l = layoutFor(3, 10, true)
    expect(l.columns).toBe(40)
    expect(l.pageSize).toBeGreaterThanOrEqual(1)
  })
})
