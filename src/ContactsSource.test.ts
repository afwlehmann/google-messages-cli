import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { loadContacts } from "./ContactsSource.js"

const run = (command: string, countryCode?: string) =>
  Effect.runPromise(
    loadContacts(command, countryCode).pipe(
      Effect.match({
        onFailure: (error) => ({ _tag: "Left" as const, left: error }),
        onSuccess: (right) => ({ _tag: "Right" as const, right }),
      }),
    ),
  )

describe("loadContacts", () => {
  it("parses the output of the configured command", async () => {
    const result = await run(`printf 'Alice Test\\t+493023125000\\nBob\\t0170 1234567\\n'`, "+49")
    expect(result._tag).toBe("Right")
    if (result._tag === "Right") {
      expect(result.right.contacts).toEqual([
        { name: "Alice Test", number: "+493023125000" },
        { name: "Bob", number: "+491701234567" },
      ])
    }
  })

  it("fails with the exit code and the first stderr line, never the stdout", async () => {
    const result = await run(`echo secret-stdout; echo 'khard: not found' >&2; exit 3`)
    expect(result._tag).toBe("Left")
    if (result._tag === "Left") {
      expect(result.left).toMatchObject({ _tag: "ContactsCommandFailed" })
      expect(result.left.message).toContain("exit code 3: khard: not found")
      expect(result.left.message).not.toContain("secret-stdout")
    }
  })
})
