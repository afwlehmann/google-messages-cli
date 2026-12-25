import { execFile } from "node:child_process"
import { Effect } from "effect"
import { ContactsCommandFailed } from "./Domain.js"
import { parseContacts, type ParsedContacts } from "./Contacts.js"

const TIMEOUT_MS = 15_000
const MAX_OUTPUT = 8 * 1024 * 1024

/** Run the user's shell command; resolves with its stdout, rejects with a short reason. */
const runCommand = (command: string): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(
      "/bin/sh",
      ["-c", command],
      { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error === null) return resolve(stdout)
        if (error.killed) return reject(new Error(`no answer within ${TIMEOUT_MS / 1000} s`))
        const hint = stderr.trim().split("\n")[0]?.slice(0, 200) ?? ""
        const code = typeof error.code === "number" ? `exit code ${error.code}` : String(error.code)
        reject(new Error(hint === "" ? code : `${code}: ${hint}`))
      },
    )
  })

/**
 * Ask the user's own contacts command for `name<TAB>number` lines. The command line comes from
 * the user's configuration (it runs through `sh -c`, like any shell alias of theirs); its output
 * is private and only parsed, never logged.
 */
export const loadContacts = (
  command: string,
  countryCode: string | undefined,
): Effect.Effect<ParsedContacts, ContactsCommandFailed> =>
  Effect.tryPromise({
    try: () => runCommand(command),
    catch: (e) => new ContactsCommandFailed({ reason: e instanceof Error ? e.message : String(e) }),
  }).pipe(Effect.map((stdout) => parseContacts(stdout, countryCode)))
