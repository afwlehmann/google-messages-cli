import { isAbsolute, join } from "node:path"
import { findBrowser } from "./Executable.js"

export interface Env {
  /** Default profile location (before `--profile` overrides it). */
  readonly defaultProfile: string
  /** `undefined` means: no installed browser found, rely on PATH (`chromium`). */
  readonly executablePath: string | undefined
  readonly port: number
  readonly sandbox: boolean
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
): EnvResult => {
  const problems: Array<string> = []

  const xdg = vars["XDG_DATA_HOME"]
  // XDG spec: relative values must be ignored (an unset or empty variable is not a problem).
  const dataHome = xdg !== undefined && isAbsolute(xdg) ? xdg : join(home, ".local", "share")

  const rawPort = vars["GOOGLE_MESSAGES_PORT"] ?? "9333"
  const port = Number(rawPort)
  if (!/^\d+$/.test(rawPort) || port < 1 || port > 65_535) {
    problems.push(
      `GOOGLE_MESSAGES_PORT must be an integer in 1-65535, got ${JSON.stringify(rawPort)}`,
    )
  }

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
        },
      }
}
