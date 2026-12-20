import { Effect } from "effect"
import type { Page } from "playwright-core"
import { Browser } from "./Browser.js"
import { dom } from "./Dom.js"
import { conversationIdFromHref } from "./Parse.js"
import {
  BASE_URL,
  selectors,
  selectorScope,
  type SelectorName,
  type SelectorScope,
} from "./Selectors.js"
import { readSkeleton, type Skeletons } from "./Skeleton.js"

export interface SelectorCheck {
  readonly name: SelectorName
  readonly selector: string
  readonly scope: SelectorScope
  /** Matches on the page where this selector applies; `undefined` when it cannot be checked statically. */
  readonly matches: number | undefined
}

export interface DoctorReport {
  readonly checks: ReadonlyArray<SelectorCheck>
  readonly skeletons: Skeletons
}

const names = Object.keys(selectors) as ReadonlyArray<SelectorName>

const isRequired = (scope: SelectorScope): boolean => scope === "list" || scope === "thread"

/** Required selectors that matched nothing: the web UI changed (or the thread could not open). */
export const missingRequired = (
  checks: ReadonlyArray<SelectorCheck>,
): ReadonlyArray<SelectorName> =>
  checks.filter((c) => isRequired(c.scope) && (c.matches ?? 0) === 0).map((c) => c.name)

const status = (c: SelectorCheck): string =>
  c.matches === undefined
    ? "not checked (interactive)"
    : c.matches > 0
      ? `ok (${c.matches})`
      : isRequired(c.scope)
        ? "MISSING"
        : "none (optional)"

export const formatDoctor = (
  checks: ReadonlyArray<SelectorCheck>,
  drift: ReadonlyArray<string>,
): string =>
  [
    ...checks.map((c) => `${status(c).padEnd(26)} ${c.name}  ${c.selector}`),
    ...(drift.length === 0 ? [] : ["", "Structure drift vs recorded skeleton:", ...drift]),
  ].join("\n")

/** Count matches of every selector of the given scopes on the current page. */
const countScopes = (
  page: Page,
  scopes: ReadonlyArray<SelectorScope>,
): Promise<ReadonlyArray<SelectorCheck>> =>
  Promise.all(
    names.map(async (name): Promise<SelectorCheck> => {
      const scope = selectorScope[name]
      const selector = selectors[name]
      return scopes.includes(scope)
        ? { name, selector, scope, matches: await page.locator(selector).count() }
        : { name, selector, scope, matches: undefined }
    }),
  )

/** Merge per-page results: a selector's count is the sum over the pages where it was counted. */
const merge = (
  a: ReadonlyArray<SelectorCheck>,
  b: ReadonlyArray<SelectorCheck>,
): ReadonlyArray<SelectorCheck> =>
  a.map((x, i) => {
    const y = b[i]
    const matches =
      x.matches === undefined && y?.matches === undefined
        ? undefined
        : (x.matches ?? 0) + (y?.matches ?? 0)
    return { ...x, matches }
  })

/**
 * Check every selector against the live site and snapshot the structure of one conversation
 * row and one message row. Opens the first conversation for the thread-level checks.
 */
export const runDoctor = Effect.fn("runDoctor")(function* () {
  const { page } = yield* Browser
  yield* dom("wait for conversation list", selectors.conversationItem, () =>
    page.locator(selectors.conversationItem).first().waitFor({ timeout: 30_000 }),
  )
  const listChecks = yield* dom("check list selectors", selectors.conversationList, () =>
    countScopes(page, ["list", "optional"]),
  )
  const listItem = yield* dom("snapshot conversation row", selectors.conversationItem, () =>
    page.evaluate(readSkeleton, selectors.conversationItem),
  )
  // The very first conversation may have no text rows (media only, still loading): try the
  // first few, stop at the first thread that shows message rows.
  const hrefs = yield* dom("read conversation links", selectors.conversationLink, async () =>
    page
      .locator(selectors.conversationItem)
      .locator(selectors.conversationLink)
      .evaluateAll((els) => els.slice(0, 3).map((e) => e.getAttribute("href") ?? "")),
  )
  const opened = yield* Effect.promise(async () => {
    for (const href of hrefs) {
      const id = conversationIdFromHref(href)
      if (id === "") continue
      await page.goto(`${BASE_URL}/${id}`, { waitUntil: "domcontentloaded" })
      const ok = await page
        .locator(selectors.messageRow)
        .first()
        .waitFor({ timeout: 15_000 })
        .then(
          () => true,
          () => false,
        )
      if (ok) return true
    }
    return false
  })
  const threadChecks = opened
    ? yield* dom("check thread selectors", selectors.messageRow, () =>
        countScopes(page, ["thread", "optional"]),
      )
    : listChecks.map((c) => ({ ...c, matches: c.scope === "thread" ? 0 : undefined }))
  const messageRow = opened
    ? yield* dom("snapshot message row", selectors.messageRow, () =>
        page.evaluate(readSkeleton, selectors.messageRow),
      )
    : ""
  const checks = merge(listChecks, threadChecks)
  const report: DoctorReport = { checks, skeletons: { listItem, messageRow } }
  return report
})
