import type { Page } from "playwright-core"
import { conversationIdFromHref } from "./Parse.js"
import { readSkeleton } from "./Skeleton.js"
import { BASE_URL, selectors } from "./Selectors.js"

/** First word only: UI labels may embed a contact name ("Block Alice"), so the rest is dropped. */
export const redactLabel = (text: string): string => {
  const first = text.trim().split(/\s+/)[0] ?? ""
  return first === "" ? "" : text.trim().includes(" ") ? `${first} …` : first
}

export interface DeleteFlowProbe {
  readonly menuOpened: boolean
  readonly menuSkeleton: string
  readonly menuItems: ReadonlyArray<string>
  readonly dialogOpened: boolean
  readonly dialogSkeleton: string
  readonly dialogButtons: ReadonlyArray<string>
  readonly note: string
  /** Only when the right-click did not open a menu: what the hovered message row offers. */
  readonly rowSkeleton?: string
  readonly rowControls?: ReadonlyArray<string>
}

const PANEL = "[role='menu'], .mat-mdc-menu-panel, mat-menu-panel"
const DIALOG = "[role='dialog'], mws-dialog, mat-dialog-container, .mdc-dialog"

/**
 * Walk the delete flow far enough to learn its DOM, WITHOUT deleting anything: open the first
 * conversation's options menu, click its Delete entry (which only opens a confirmation dialog),
 * record both structures, then cancel. Output is structure and redacted labels only.
 */
export const probeDeleteFlow = async (page: Page): Promise<DeleteFlowProbe> => {
  const empty = { menuSkeleton: "", menuItems: [], dialogSkeleton: "", dialogButtons: [] }
  const item = page.locator(selectors.conversationItem).first()
  await item.hover()
  const opener = item.locator(selectors.conversationMenuButton).first()
  try {
    await opener.click({ force: true, timeout: 5_000 })
    await page.locator(PANEL).first().waitFor({ state: "visible", timeout: 5_000 })
  } catch {
    return { ...empty, menuOpened: false, dialogOpened: false, note: "options menu did not open" }
  }
  const menuSkeleton = await page.evaluate(readSkeleton, PANEL)
  const entries = await page.locator(`${PANEL} [role='menuitem'], ${PANEL} button`).allInnerTexts()
  const menuItems = entries.map(redactLabel).filter((l) => l !== "")
  const del = page.locator(selectors.menuDelete).first()
  try {
    await del.click({ timeout: 5_000 })
    await page.locator(DIALOG).first().waitFor({ state: "visible", timeout: 5_000 })
  } catch {
    await page.keyboard.press("Escape")
    return {
      menuOpened: true,
      menuSkeleton,
      menuItems,
      dialogOpened: false,
      dialogSkeleton: "",
      dialogButtons: [],
      note: `menu entry matched by selectors.menuDelete did not open a dialog (selector: ${selectors.menuDelete})`,
    }
  }
  const dialogSkeleton = await page.evaluate(readSkeleton, DIALOG)
  const buttons = await page.locator(`${DIALOG} button`).allInnerTexts()
  const dialogButtons = buttons.map(redactLabel).filter((l) => l !== "")
  await page.keyboard.press("Escape") // cancel: the confirming click is never made
  return {
    menuOpened: true,
    menuSkeleton,
    menuItems,
    dialogOpened: true,
    dialogSkeleton,
    dialogButtons,
    note: "cancelled with Escape; nothing was deleted",
  }
}

/**
 * Same idea for a single MESSAGE: open the first conversation, right-click its newest message,
 * record the menu, click the entry whose label starts with "Delete" (it only opens a
 * confirmation dialog), record the dialog and cancel. Nothing is deleted.
 */
export const probeMessageFlow = async (page: Page): Promise<DeleteFlowProbe> => {
  const empty = { menuSkeleton: "", menuItems: [], dialogSkeleton: "", dialogButtons: [] }
  const fail = (note: string, extra: Partial<DeleteFlowProbe> = {}): DeleteFlowProbe => ({
    ...empty,
    menuOpened: false,
    dialogOpened: false,
    note,
    ...extra,
  })
  // Same route the real delete takes: read the first row's id, then navigate to it. Each step
  // reports separately so a failure says what was (not) found.
  const item = page.locator(selectors.conversationItem).first()
  try {
    await item.waitFor({ state: "visible", timeout: 20_000 })
  } catch {
    return fail("no conversation row became visible")
  }
  const href =
    (await item
      .locator(selectors.conversationLink)
      .first()
      .getAttribute("href", { timeout: 5_000 })
      .catch(() => null)) ?? ""
  const id = conversationIdFromHref(href)
  if (id === "") return fail("the first row has no readable conversation link")
  try {
    await page.goto(`${BASE_URL}/${id}`, { waitUntil: "domcontentloaded" })
    await page.locator(selectors.messageRow).first().waitFor({ timeout: 20_000 })
  } catch {
    const rows = await page.locator(selectors.messageRow).count()
    return fail(
      `conversation opened but no message row appeared (rows: ${rows}, selector: ${selectors.messageRow})`,
    )
  }
  const row = page.locator(selectors.messageRow).last()
  const panelShown = () =>
    page
      .locator(PANEL)
      .first()
      .waitFor({ state: "visible", timeout: 3_000 })
      .then(
        () => true,
        () => false,
      )
  await row.click({ button: "right", timeout: 5_000 }).catch(() => undefined)
  if (!(await panelShown())) {
    // No context menu: hover the row and look for an options button inside it.
    await row.hover().catch(() => undefined)
    await row.evaluate((el) => el.setAttribute("data-gm-probe", ""))
    const rowSkeleton = await page.evaluate(readSkeleton, "[data-gm-probe]")
    const rowControls = await row.evaluate((el) =>
      [...el.querySelectorAll("button, [role='button'], [mat-icon-button]")].map((b) => {
        const label = (b.getAttribute("aria-label") ?? "").trim().split(/\s+/)[0] ?? ""
        const attrs = b.getAttributeNames().filter((n) => n.startsWith("data-e2e"))
        return `${b.tagName.toLowerCase()}[aria-label=${label}${label === "" ? "" : " …"};${attrs.join(",")}]`
      }),
    )
    const candidate = row.locator(selectors.messageMenuButton).first()
    try {
      await candidate.click({ force: true, timeout: 3_000 })
    } catch {
      return fail("no menu on right-click, and no options button found in the hovered row", {
        rowSkeleton,
        rowControls,
      })
    }
    if (!(await panelShown())) {
      return fail("clicked a row button but no menu appeared", { rowSkeleton, rowControls })
    }
  }
  const menuSkeleton = await page.evaluate(readSkeleton, PANEL)
  const entries = await page.locator(`${PANEL} button, ${PANEL} [role='menuitem']`).allInnerTexts()
  const menuItems = entries.map(redactLabel).filter((l) => l !== "")
  const del = page.locator(selectors.messageMenuDelete).first()
  try {
    await del.click({ timeout: 5_000 })
    await page.locator(DIALOG).first().waitFor({ state: "visible", timeout: 5_000 })
  } catch {
    await page.keyboard.press("Escape")
    return fail("no menu entry starting with 'Delete' opened a dialog", {
      menuOpened: true,
      menuSkeleton,
      menuItems,
    })
  }
  const dialogSkeleton = await page.evaluate(readSkeleton, DIALOG)
  const buttons = await page.locator(`${DIALOG} button`).allInnerTexts()
  const dialogButtons = buttons.map(redactLabel).filter((l) => l !== "")
  await page.keyboard.press("Escape")
  return {
    menuOpened: true,
    menuSkeleton,
    menuItems,
    dialogOpened: true,
    dialogSkeleton,
    dialogButtons,
    note: "cancelled with Escape; nothing was deleted",
  }
}
