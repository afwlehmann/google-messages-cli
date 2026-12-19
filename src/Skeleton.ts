/**
 * Structure-only snapshot of a DOM subtree: `tag.class[attribute names]` per line, indented by
 * depth. Text, ids and attribute VALUES are dropped, so a recorded skeleton contains no personal
 * data and can be committed as the reference for "what the real Google Messages looks like".
 *
 * `readSkeleton` runs inside the page (via `page.evaluate`), so it must stay self-contained.
 */
export const readSkeleton = (selector: string): string => {
  const render = (el: Element, depth: number): string =>
    depth > 8
      ? ""
      : `${"  ".repeat(depth)}${el.tagName.toLowerCase()}${
          typeof el.className === "string" && el.className.trim() !== ""
            ? "." + el.className.trim().split(/\s+/).join(".")
            : ""
        }[${el
          .getAttributeNames()
          .filter((n) => n !== "class")
          .join(",")}]\n${[...el.children].map((c) => render(c, depth + 1)).join("")}`
  const root = document.querySelector(selector)
  return root === null ? "" : render(root, 0)
}

export interface Skeletons {
  readonly listItem: string
  readonly messageRow: string
}

/** Lines present in only one of the two skeletons, prefixed `-` (recorded only) or `+` (live only). */
export const diffSkeleton = (recorded: string, live: string): ReadonlyArray<string> => {
  const lines = (s: string): ReadonlyArray<string> => s.split("\n").filter((l) => l.trim() !== "")
  const count = (xs: ReadonlyArray<string>): ReadonlyMap<string, number> =>
    xs.reduce((m, x) => new Map(m).set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())
  const a = count(lines(recorded))
  const b = count(lines(live))
  const only = (
    from: ReadonlyMap<string, number>,
    other: ReadonlyMap<string, number>,
    sign: string,
  ) =>
    [...from].flatMap(([line, n]) =>
      Array.from({ length: Math.max(0, n - (other.get(line) ?? 0)) }, () => `${sign} ${line}`),
    )
  return [...only(a, b, "-"), ...only(b, a, "+")]
}

export const diffSkeletons = (recorded: Skeletons, live: Skeletons): ReadonlyArray<string> => [
  ...diffSkeleton(recorded.listItem, live.listItem).map((l) => `listItem ${l}`),
  ...diffSkeleton(recorded.messageRow, live.messageRow).map((l) => `messageRow ${l}`),
]
