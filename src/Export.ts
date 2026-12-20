import { writeFile } from "node:fs/promises"
import { Effect } from "effect"
import { archiveJson, buildArchive, type ConversationExport } from "./Archive.js"
import { ExportWriteError, type Conversation } from "./Domain.js"
import { readMessages } from "./Messages.js"

/** Enough to cover any real conversation: history loading stops once the top is reached. */
export const ALL_MESSAGES = 1_000_000

/** Read the newest `depth` messages of each conversation, one after the other. */
export const readForExport = Effect.fn("readForExport")(function* (
  conversations: ReadonlyArray<Conversation>,
  depth: number,
) {
  return yield* Effect.forEach(
    conversations,
    (conversation) =>
      readMessages(conversation, depth).pipe(
        Effect.tap((messages) =>
          Effect.logDebug("export: read conversation", { messages: messages.length }),
        ),
        Effect.map((messages): ConversationExport => ({ conversation, messages })),
      ),
    { concurrency: 1 },
  )
})

/**
 * Write the archive as private JSON (mode 0600). Never overwrites: an existing file fails the
 * export, so an old archive cannot be destroyed by a new run.
 */
export const writeArchive = (
  path: string,
  exportedAt: string,
  items: ReadonlyArray<ConversationExport>,
) =>
  Effect.tryPromise({
    try: () =>
      writeFile(path, archiveJson(buildArchive(exportedAt, items)), { flag: "wx", mode: 0o600 }),
    catch: (cause) => new ExportWriteError({ path, cause }),
  })
