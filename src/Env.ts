import { isAbsolute, join } from "node:path"
import { findBrowser } from "./Executable.js"

export interface Env {
  /** Default profile location (before `--profile` overrides it). */
  readonly defaultProfile: string
  /** `undefined` means: no installed browser found, rely on PATH (`chromium`). */
  readonly executablePath: string | undefined
  /** Explicit CDP port; `undefined` means the browser picks a free one automatically. */
  readonly port: number | undefined
  readonly sandbox: boolean
  /** Shell command printing `name<TAB>number` lines (your address book), or `undefined`. */
  readonly contactsCommand: string | undefined
  /** Country code (`+49`) that turns national address-book numbers (`0170…`) international. */
  readonly defaultCountryCode: string | undefined
}

const CONFIG_KEYS = ["contactsCommand", "defaultCountryCode"] as const

interface FileConfig {
  readonly contactsCommand: string | undefined
  readonly defaultCountryCode: string | undefined
}

const isCountryCode = (value: string): boolean => /^\+[1-9]\d{0,2}$/.test(value)

/** `stat` facts about one file, narrowed to what the config checks need. */
export interface FileInfo {
  readonly size: number
  readonly mode: number
  readonly isFile: boolean
}

/** Hard limit for the config file: it is a handful of keys, never a data dump. */
const MAX_CONFIG_BYTES = 65_536

/** Validate the optional config file (`config.json`); every problem is reported, none guessed. */
const parseConfigFile = (
  text: string | undefined,
  path: string,
  problems: Array<string>,
  statFile: (path: string) => FileInfo | undefined,
): FileConfig => {
  const empty: FileConfig = { contactsCommand: undefined, defaultCountryCode: undefined }
  if (text === undefined) return empty
  // The stat facts are injected so tests can fake them; `undefined` (no information) skips the
  // checks instead of guessing. The file is read because it exists, so the checks must not
  // weaken that: it has to be a regular, reasonably small, privately-writable file, never a
  // directory, a huge data blob or something other users on the machine can rewrite.
  const st = statFile(path)
  if (st !== undefined) {
    if (!st.isFile) problems.push(`${path} must be a regular file`)
    if (st.size > MAX_CONFIG_BYTES)
      problems.push(`${path} is too large (${st.size} bytes; the limit is ${MAX_CONFIG_BYTES})`)
    if ((st.mode & 0o022) !== 0) problems.push(`${path} must not be group- or world-writable`)
  }
  const json = ((): unknown => {
    try {
      return JSON.parse(text)
    } catch {
      return undefined
    }
  })()
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    problems.push(`${path} must contain a JSON object`)
    return empty
  }
  const record = json as Record<string, unknown>
  const unknown = Object.keys(record).filter(
    (k) => !(CONFIG_KEYS as ReadonlyArray<string>).includes(k),
  )
  if (unknown.length > 0) {
    problems.push(
      `${path}: unknown key(s) ${unknown.join(", ")} (known: ${CONFIG_KEYS.join(", ")})`,
    )
  }
  const text_ = (key: (typeof CONFIG_KEYS)[number]): string | undefined => {
    const value = record[key]
    if (value === undefined) return undefined
    if (typeof value !== "string" || value.trim() === "") {
      problems.push(`${path}: ${key} must be a non-empty string`)
      return undefined
    }
    return value
  }
  const defaultCountryCode = text_("defaultCountryCode")
  if (defaultCountryCode !== undefined && !isCountryCode(defaultCountryCode)) {
    problems.push(
      `${path}: defaultCountryCode must look like +49, got ${JSON.stringify(defaultCountryCode)}`,
    )
  }
  return { contactsCommand: text_("contactsCommand"), defaultCountryCode }
}

export type EnvResult =
  | { readonly _tag: "Ok"; readonly env: Env }
  | { readonly _tag: "Invalid"; readonly problems: ReadonlyArray<string> }

/**
 * Validate the process environment once, at startup, and report EVERY problem together:
 * a typo must stop the tool before it touches the browser or your data, never silently turn
 * into a default. Pure: the environment, home directory and file check are passed in.
 */
export const parseEnv = (
  vars: Readonly<Record<string, string | undefined>>,
  home: string,
  exists: (path: string) => boolean,
  readText: (path: string) => string | undefined = () => undefined,
  statFile: (path: string) => FileInfo | undefined = () => undefined,
): EnvResult => {
  const problems: Array<string> = []

  const xdg = vars["XDG_DATA_HOME"]
  // XDG spec: relative values must be ignored (an unset or empty variable is not a problem).
  const dataHome = xdg !== undefined && isAbsolute(xdg) ? xdg : join(home, ".local", "share")

  const xdgConfig = vars["XDG_CONFIG_HOME"]
  const configHome =
    xdgConfig !== undefined && isAbsolute(xdgConfig) ? xdgConfig : join(home, ".config")
  const configPath = join(configHome, "google-messages", "config.json")
  const file = parseConfigFile(readText(configPath), configPath, problems, statFile)

  // Environment variables win over the file; an empty one counts as unset.
  const fromEnv = (name: string): string | undefined => {
    const value = vars[name]
    return value === undefined || value === "" ? undefined : value
  }
  const contactsCommand = fromEnv("GOOGLE_MESSAGES_CONTACTS_COMMAND") ?? file.contactsCommand
  const envCountryCode = fromEnv("GOOGLE_MESSAGES_DEFAULT_COUNTRY_CODE")
  const defaultCountryCode = envCountryCode ?? file.defaultCountryCode
  if (envCountryCode !== undefined && !isCountryCode(envCountryCode)) {
    problems.push(
      `GOOGLE_MESSAGES_DEFAULT_COUNTRY_CODE must look like +49, got ${JSON.stringify(envCountryCode)}`,
    )
  }

  // Unset: the browser picks a free debugging port itself (no fixed, predictable port to
  // squat on). Set: validated exactly as before — any value that is not an integer in
  // 1-65535 is a problem, never silently turned into a default.
  const rawPort = vars["GOOGLE_MESSAGES_PORT"]
  const port =
    rawPort === undefined
      ? undefined
      : /^\d+$/.test(rawPort) && Number(rawPort) >= 1 && Number(rawPort) <= 65_535
        ? Number(rawPort)
        : (problems.push(
            `GOOGLE_MESSAGES_PORT must be an integer in 1-65535, got ${JSON.stringify(rawPort)}`,
          ),
          undefined)

  const rawSandbox = vars["GOOGLE_MESSAGES_NO_SANDBOX"]
  if (rawSandbox !== undefined && rawSandbox !== "" && rawSandbox !== "0" && rawSandbox !== "1") {
    problems.push(`GOOGLE_MESSAGES_NO_SANDBOX must be 0 or 1, got ${JSON.stringify(rawSandbox)}`)
  }

  const override = vars["GOOGLE_MESSAGES_CHROMIUM"]
  if (override !== undefined && override !== "" && !exists(override)) {
    problems.push(`GOOGLE_MESSAGES_CHROMIUM points to a missing file: ${override}`)
  }

  return problems.length > 0
    ? { _tag: "Invalid", problems }
    : {
        _tag: "Ok",
        env: {
          defaultProfile: join(dataHome, "google-messages", "profile"),
          executablePath: findBrowser(
            override === "" ? { ...vars, GOOGLE_MESSAGES_CHROMIUM: undefined } : vars,
            exists,
          ),
          port,
          sandbox: rawSandbox !== "1",
          contactsCommand,
          defaultCountryCode,
        },
      }
}
