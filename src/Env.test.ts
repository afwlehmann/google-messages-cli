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
      port: undefined,
      sandbox: true,
      contactsCommand: undefined,
      defaultCountryCode: undefined,
    })
  })

  it("honours an absolute XDG_DATA_HOME and ignores a relative one", () => {
    expect(ok({ XDG_DATA_HOME: "/data" }).defaultProfile).toBe("/data/google-messages/profile")
    expect(ok({ XDG_DATA_HOME: "relative/dir" }).defaultProfile).toBe(
      "/home/u/.local/share/google-messages/profile",
    )
  })

  it("leaves the port undefined when GOOGLE_MESSAGES_PORT is unset (automatic port)", () => {
    expect(ok({ GOOGLE_MESSAGES_PORT: undefined }).port).toBeUndefined()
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

describe("parseEnv: contacts configuration", () => {
  const configPath = "/home/u/.config/google-messages/config.json"
  const withFile = (text: string | undefined, vars: Record<string, string | undefined> = {}) =>
    parseEnv(vars, "/home/u", none, (p) => (p === configPath ? text : undefined))
  const okWith = (text: string | undefined, vars: Record<string, string | undefined> = {}) => {
    const r = withFile(text, vars)
    if (r._tag !== "Ok") throw new Error(r.problems.join("; "))
    return r.env
  }

  it("reads the command and country code from the config file", () => {
    const env = okWith('{"contactsCommand":"khard phone","defaultCountryCode":"+49"}')
    expect(env.contactsCommand).toBe("khard phone")
    expect(env.defaultCountryCode).toBe("+49")
  })

  it("lets environment variables win over the file; empty ones count as unset", () => {
    const text = '{"contactsCommand":"from-file","defaultCountryCode":"+49"}'
    const env = okWith(text, {
      GOOGLE_MESSAGES_CONTACTS_COMMAND: "from-env",
      GOOGLE_MESSAGES_DEFAULT_COUNTRY_CODE: "+44",
    })
    expect(env).toMatchObject({ contactsCommand: "from-env", defaultCountryCode: "+44" })
    expect(okWith(text, { GOOGLE_MESSAGES_CONTACTS_COMMAND: "" }).contactsCommand).toBe("from-file")
  })

  it("honours XDG_CONFIG_HOME when it is absolute", () => {
    const r = parseEnv({ XDG_CONFIG_HOME: "/cfg" }, "/home/u", none, (p) =>
      p === "/cfg/google-messages/config.json" ? '{"contactsCommand":"x"}' : undefined,
    )
    expect(r._tag === "Ok" && r.env.contactsCommand).toBe("x")
  })

  it("has no contacts command without any configuration", () => {
    expect(okWith(undefined).contactsCommand).toBeUndefined()
  })

  it("reports invalid files and values instead of guessing", () => {
    const problemsOf = (text: string, vars = {}) => {
      const r = withFile(text, vars)
      return r._tag === "Invalid" ? r.problems.join("\n") : ""
    }
    expect(problemsOf("not json")).toMatch(/must contain a JSON object/)
    expect(problemsOf("[]")).toMatch(/must contain a JSON object/)
    expect(problemsOf('{"contactCommand":"x"}')).toMatch(/unknown key\(s\) contactCommand/)
    expect(problemsOf('{"contactsCommand":""}')).toMatch(
      /contactsCommand must be a non-empty string/,
    )
    expect(problemsOf('{"defaultCountryCode":"49"}')).toMatch(
      /defaultCountryCode must look like \+49/,
    )
    expect(problemsOf("{}", { GOOGLE_MESSAGES_DEFAULT_COUNTRY_CODE: "x" })).toMatch(
      /GOOGLE_MESSAGES_DEFAULT_COUNTRY_CODE must look like/,
    )
  })
})

describe("parseEnv: config file stat checks", () => {
  const configPath = "/home/u/.config/google-messages/config.json"
  const text = '{"contactsCommand":"khard phone"}'
  const run = (
    stat: { size: number; mode: number; isFile: boolean } | undefined,
  ): ReadonlyArray<string> => {
    const r = parseEnv(
      {},
      "/home/u",
      none,
      (p) => (p === configPath ? text : undefined),
      () => stat,
    )
    return r._tag === "Invalid" ? r.problems : []
  }

  it("accepts a small, regular, privately-writable file", () => {
    expect(run({ size: 30, mode: 0o600, isFile: true })).toEqual([])
  })

  it("rejects something that is not a regular file", () => {
    expect(run({ size: 30, mode: 0o600, isFile: false })).toEqual([
      `${configPath} must be a regular file`,
    ])
  })

  it("rejects an oversized file", () => {
    expect(run({ size: 65_537, mode: 0o600, isFile: true })).toEqual([
      `${configPath} is too large (65537 bytes; the limit is 65536)`,
    ])
  })

  it("rejects a group- or world-writable file", () => {
    expect(run({ size: 30, mode: 0o664, isFile: true })).toEqual([
      `${configPath} must not be group- or world-writable`,
    ])
  })

  it("reports every stat problem at once", () => {
    expect(run({ size: 100_000, mode: 0o666, isFile: false })).toHaveLength(3)
  })

  it("skips the stat checks when no information is available", () => {
    expect(run(undefined)).toEqual([])
  })
})
