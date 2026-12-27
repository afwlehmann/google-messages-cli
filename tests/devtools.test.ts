import { describe, expect, it } from "vitest"
import { parseDevtoolsPort, validVersionResponse } from "../src/Browser.js"

describe("parseDevtoolsPort", () => {
  it("reads the port from the first line", () => {
    expect(parseDevtoolsPort("9444\n")).toBe(9444)
    expect(parseDevtoolsPort("9444")).toBe(9444)
  })

  it("uses only the first line of a multi-line file", () => {
    expect(parseDevtoolsPort("9444\n/dev/browser\n")).toBe(9444)
  })

  it("tolerates surrounding whitespace", () => {
    expect(parseDevtoolsPort(" 9444 \n")).toBe(9444)
  })

  it("rejects garbage, 0 and out-of-range ports", () => {
    for (const bad of ["", "nope", "0", "70000", "-1", "1.5", "9444x", "\n9444"]) {
      expect(parseDevtoolsPort(bad), JSON.stringify(bad)).toBeUndefined()
    }
  })
})

describe("validVersionResponse", () => {
  const version = (browser: string, ws: string): unknown => ({
    Browser: browser,
    "Protocol-Version": "1.3",
    webSocketDebuggerUrl: ws,
  })
  const port = 9444

  it("accepts Chromium-family browsers whose ws URL points at this very port", () => {
    for (const browser of [
      "Chrome/120.0.6099.109",
      "HeadlessChrome/120.0.6099.109",
      "Edg/120.0.2210.61",
      "Brave/1.61.101",
      "chromium",
    ]) {
      expect(
        validVersionResponse(version(browser, `ws://127.0.0.1:${port}/devtools/browser/x`), port),
        browser,
      ).toBe(true)
    }
  })

  it("rejects a non-Chromium Browser string", () => {
    expect(
      validVersionResponse(
        version("Firefox/121.0", `ws://127.0.0.1:${port}/devtools/browser/x`),
        port,
      ),
    ).toBe(false)
  })

  it("rejects a ws URL for a different host or port", () => {
    expect(
      validVersionResponse(version("Chrome/120.0", `ws://127.0.0.1:9333/devtools/browser/x`), port),
    ).toBe(false)
    expect(
      validVersionResponse(
        version("Chrome/120.0", `ws://localhost:${port}/devtools/browser/x`),
        port,
      ),
    ).toBe(false)
    expect(
      validVersionResponse(
        version("Chrome/120.0", `wss://127.0.0.1:${port}/devtools/browser/x`),
        port,
      ),
    ).toBe(false)
  })

  it("rejects missing fields and non-object bodies", () => {
    expect(validVersionResponse({}, port)).toBe(false)
    expect(validVersionResponse({ Browser: "Chrome/120.0" }, port)).toBe(false)
    expect(validVersionResponse({ webSocketDebuggerUrl: `ws://127.0.0.1:${port}/x` }, port)).toBe(
      false,
    )
    expect(validVersionResponse(null, port)).toBe(false)
    expect(validVersionResponse("Chrome", port)).toBe(false)
    expect(validVersionResponse(42, port)).toBe(false)
  })
})
