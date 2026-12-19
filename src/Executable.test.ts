import { describe, expect, it } from "vitest"
import { browserCandidates, findBrowser } from "./Executable.js"

describe("findBrowser", () => {
  it("prefers GOOGLE_MESSAGES_CHROMIUM over any installed browser", () => {
    expect(findBrowser({ GOOGLE_MESSAGES_CHROMIUM: "/opt/mine" }, () => true)).toBe("/opt/mine")
  })

  it("picks the first existing candidate in preference order", () => {
    const chromium = "/Applications/Chromium.app/Contents/MacOS/Chromium"
    const present = new Set([chromium, "/usr/bin/chromium"])
    expect(findBrowser({}, (p) => present.has(p))).toBe(chromium)
  })

  it("prefers Google Chrome when several browsers exist", () => {
    expect(findBrowser({}, () => true)).toBe(browserCandidates[0])
  })

  it("returns undefined when nothing is installed", () => {
    expect(findBrowser({}, () => false)).toBeUndefined()
  })
})
