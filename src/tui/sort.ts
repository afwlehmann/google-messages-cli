import type { Conversation } from "../Domain.js"

/**
 * Ordering of the conversation list.
 * - `time`: the web client's own order (newest activity first). Its timestamps are relative
 *   strings ("10:05", "Mon", "Dec 3"), so the page order is the only reliable time order.
 * - `name`: case-insensitive, accent-aware alphabetical order.
 */
export type SortKey = "time" | "name"

export interface Sort {
  readonly by: SortKey
  /** `time`: oldest first; `name`: Z to A. */
  readonly reverse: boolean
}

export const defaultSort: Sort = { by: "time", reverse: false }

export const sortConversations = (
  source: ReadonlyArray<Conversation>,
  sort: Sort,
): ReadonlyArray<Conversation> => {
  const ordered =
    sort.by === "time"
      ? source
      : source
          .map((c, position) => ({ c, position }))
          .sort(
            (a, b) =>
              a.c.name.localeCompare(b.c.name, undefined, { sensitivity: "base" }) ||
              a.position - b.position,
          )
          .map(({ c }) => c)
  return sort.reverse ? [...ordered].reverse() : ordered
}

/** Short label with an arrow: ↑ ascending (A–Z, oldest first), ↓ descending. */
export const describeSort = (sort: Sort): string =>
  sort.by === "time"
    ? sort.reverse
      ? "date ↑ oldest first"
      : "date ↓ newest first"
    : sort.reverse
      ? "name ↓ Z–A"
      : "name ↑ A–Z"

/** Orderings selectable at startup (`gm tui --sort <name>`). */
export const sortChoices = [
  ["newest", { by: "time", reverse: false }],
  ["oldest", { by: "time", reverse: true }],
  ["name", { by: "name", reverse: false }],
  ["name-desc", { by: "name", reverse: true }],
] as const satisfies ReadonlyArray<readonly [string, Sort]>
