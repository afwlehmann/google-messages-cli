import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Conversation, ExportWriteError } from "../src/Domain.js"
import { readForExport, writeArchive } from "../src/Export.js"
import { BASE_URL } from "../src/Selectors.js"
import type { FixtureConversation } from "./fixtures/messages-app.js"
import { browserAvailable, useBrowser, withApp } from "./helpers/harness.js"

const conv = (id: string, name = id) =>
  new Conversation({ id, name, snippet: "", timestamp: "Fri", unread: false })

const alice: FixtureConversation = {
  id: "c1",
  name: "Alice",
  messages: [
    { sender: "Alice", text: "Hello", time: "09:00" },
    { outgoing: true, text: "Hi Alice", time: "09:01" },
  ],
}
const bob: FixtureConversation = { id: "c2", name: "Bob", messages: [{ text: "Hey" }] }

describe.skipIf(!browserAvailable)("export", () => {
  const browser = useBrowser()

  it("archives several conversations completely, in order, as a private new file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gm-export-"))
    try {
      const path = join(dir, "archive.json")
      await withApp(browser(), { conversations: [alice, bob] }, BASE_URL, async (t) => {
        const items = await t.run(readForExport([conv("c1", "Alice"), conv("c2", "Bob")], 1_000))
        await t.run(writeArchive(path, "2026-12-20T12:00:00.000Z", items))
      })
      const archive = JSON.parse(await readFile(path, "utf8"))
      expect(archive.conversations.map((c: { id: string }) => c.id)).toEqual(["c1", "c2"])
      expect(
        archive.conversations[0].messages.map((m: { text: string; direction: string }) => [
          m.text,
          m.direction,
        ]),
      ).toEqual([
        ["Hello", "incoming"],
        ["Hi Alice", "outgoing"],
      ])
      expect((await stat(path)).mode & 0o777).toBe(0o600)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("never overwrites an existing file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gm-export-"))
    try {
      const path = join(dir, "archive.json")
      await writeFile(path, "precious")
      const error = await Effect.runPromise(
        Effect.flip(writeArchive(path, "2026-12-20T12:00:00.000Z", [])),
      )
      expect(error).toBeInstanceOf(ExportWriteError)
      expect(await readFile(path, "utf8")).toBe("precious")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
