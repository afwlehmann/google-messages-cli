import { describe, expect, it } from "vitest"
import { parseEnv, type Env } from "./Env.js"

const none = (_path: string): boolean => false
const ok = (
  vars: Record<string, string | undefined>,
  exists: (p: string) => boolean = none,
): Env => {
  const r = parseEnv(vars, "/home/u", exists)
  if (r._tag !== "Ok") throw new Error(`unexpected: ${r.problems.join("; ")}`)
  return r.env
}
const problems = (
  vars: Record<string, string | undefined>,
  exists: (p: string) => boolean = none,
) => {
  const r = parseEnv(vars, "/home/u", exists)
  return r._tag === "Invalid" ? r.problems : []
}

describe("parseEnv", () => {
  it("uses safe defaults", () => {
    expect(ok({})).toEqual({
      defaultProfile: "/home/u/.local/share/google-messages/profile",
      executablePath: undefined,
      port: 9333,
      sandbox: true,
    })
  })

  it("honours an absolute XDG_DATA_HOME and ignores a relative one", () => {
    expect(ok({ XDG_DATA_HOME: "/data" }).defaultProfile).toBe("/data/google-messages/profile")
    expect(ok({ XDG_DATA_HOME: "relative/dir" }).defaultProfile).toBe(
      "/home/u/.local/share/google-messages/profile",
    )
  })

  it("rejects an invalid port instead of falling back to NaN or a default", () => {
    for (const bad of ["abc", "", "0", "70000", "93x3", "-1", "1.5"]) {
      expect(problems({ GOOGLE_MESSAGES_PORT: bad }), bad).toHaveLength(1)
    }
    expect(ok({ GOOGLE_MESSAGES_PORT: "9444" }).port).toBe(9444)
  })

  it("only accepts 0 or 1 for GOOGLE_MESSAGES_NO_SANDBOX", () => {
    expect(ok({ GOOGLE_MESSAGES_NO_SANDBOX: "1" }).sandbox).toBe(false)
    expect(ok({ GOOGLE_MESSAGES_NO_SANDBOX: "0" }).sandbox).toBe(true)
    expect(problems({ GOOGLE_MESSAGES_NO_SANDBOX: "true" })).toHaveLength(1)
  })

  it("fails when GOOGLE_MESSAGES_CHROMIUM points to a missing file", () => {
    expect(problems({ GOOGLE_MESSAGES_CHROMIUM: "/nope" })).toEqual([
      "GOOGLE_MESSAGES_CHROMIUM points to a missing file: /nope",
    ])
    expect(ok({ GOOGLE_MESSAGES_CHROMIUM: "/yes" }, (p) => p === "/yes").executablePath).toBe(
      "/yes",
    )
  })

  it("reports every problem at once", () => {
    expect(
      problems({
        GOOGLE_MESSAGES_PORT: "x",
        GOOGLE_MESSAGES_NO_SANDBOX: "maybe",
        GOOGLE_MESSAGES_CHROMIUM: "/nope",
      }),
    ).toHaveLength(3)
  })
})
