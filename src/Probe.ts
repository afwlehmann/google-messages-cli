import type { Page } from "playwright-core"
import { conversationIdFromHref } from "./Parse.js"
import { UI_ACTION_WORDS, redactUiLabel } from "./Redact.js"
import { readSkeleton } from "./Skeleton.js"
import { BASE_URL, selectors } from "./Selectors.js"

/**
 * Redacted UI label text: only the first word survives when it is a known UI action word
 * (allowlist in Redact.ts), otherwise a placeholder. Labels may embed a contact name
 * ("More options for Alice"), so nothing else can leak into pasted probe output.
 */
export const redactLabel = redactUiLabel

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

export interface NewChatProbe {
  /** URL path after the host (contains no personal data). */
  readonly path: string
  /** Tag names on the page that look related to starting a chat. */
  readonly elements: ReadonlyArray<string>
  /** Structure around the recipient field (tags, classes, attribute names; no text or values). */
  readonly skeleton: string
  /** Editable fields: tag, relevant attribute names, aria-label cut to its first word. */
  readonly inputs: ReadonlyArray<string>
  /** Buttons and links in that area, same format. */
  readonly controls: ReadonlyArray<string>
  /** Hooks visible after typing the fictional number / after pressing Enter. */
  readonly afterTyping?: ReadonlyArray<string>
  readonly afterEnter?: ReadonlyArray<string>
  readonly note: string
}

/**
 * Look at "start chat": open the new-conversation page and record the recipient field
 * and its neighbours. Nothing is typed, no recipient is chosen, nothing is sent.
 */
export const probeNewChatFlow = async (page: Page): Promise<NewChatProbe> => {
  const none: NewChatProbe = {
    path: "",
    elements: [],
    skeleton: "",
    inputs: [],
    controls: [],
    note: "",
  }
  try {
    await page.goto(`${BASE_URL}/new`, { waitUntil: "domcontentloaded" })
    await page
      .locator("input, textarea, [contenteditable], [role='textbox'], [role='combobox']")
      .first()
      .waitFor({ timeout: 20_000 })
  } catch {
    return { ...none, path: new URL(page.url()).pathname, note: "no input field appeared" }
  }
  // The evaluate callback is serialized into the browser and cannot reference TS imports, so the
  // allowlist is passed as an argument and the same redaction is implemented inline here.
  const found = await page.evaluate(
    ({ words }) => {
      const first = (v: string | null): string => {
        const text = (v ?? "").trim()
        if (text === "") return ""
        const parts = text.split(/\s+/)
        const word = parts[0] ?? ""
        if (word === "" || !words.includes(word.toLowerCase())) return "…"
        return parts.length === 1 ? word : `${word} …`
      }
      const describe = (e: Element): string =>
        `${e.tagName.toLowerCase()}[${e
          .getAttributeNames()
          .filter(
            (n) =>
              n.startsWith("data-e2e") ||
              ["contenteditable", "role", "type", "inputmode", "autocomplete"].includes(n),
          )
          .join(",")};aria-label=${first(e.getAttribute("aria-label"))}${
          e.getAttribute("placeholder") === null
            ? ""
            : `;placeholder=${first(e.getAttribute("placeholder"))}`
        }]`
      const elements = [
        ...new Set(
          [...document.querySelectorAll("*")]
            .map((e) => e.tagName.toLowerCase())
            .filter((t) => /new|contact|recipient|chip|start|compose/.test(t)),
        ),
      ]
      const fields = [
        ...document.querySelectorAll(
          "input, textarea, [contenteditable], [role='textbox'], [role='combobox']",
        ),
      ]
      const field = fields[0]
      const root =
        field?.closest(
          "mw-new-conversation-container, mws-new-conversation, [class*='new-conversation' i]",
        ) ??
        field?.parentElement?.parentElement?.parentElement ??
        null
      root?.setAttribute("data-gm-probe", "")
      return {
        elements,
        inputs: fields.map(describe),
        controls: root === null ? [] : [...root.querySelectorAll("button, a")].map(describe),
      }
    },
    { words: UI_ACTION_WORDS },
  )
  const skeleton = await page.evaluate(readSkeleton, "[data-gm-probe]")
  // Step 2: type a FICTIONAL number (Berlin film block, reserved: nobody owns it) and press Enter.
  // No message is written, so no conversation is created; the page is left again below.
  const afterTyping = await hooks(page, async () => {
    await page.locator("input[data-e2e-contact-input]").first().fill(PROBE_NUMBER)
    await page.waitForTimeout(3_000)
  })
  const afterEnter = await hooks(page, async () => {
    await page.keyboard.press("Enter")
    await page.waitForTimeout(3_000)
  })
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded" }).catch(() => undefined)
  return {
    path: new URL(page.url()).pathname,
    elements: found.elements,
    skeleton,
    inputs: found.inputs,
    controls: found.controls,
    afterTyping,
    afterEnter,
    note: "only a fictional number was typed; nothing was selected as a person or sent",
  }
}

/** Reserved fictional number (Berlin 030 23125: film use), never a real person's. */
const PROBE_NUMBER = "+493023125000"

/** The `data-e2e-*` hooks (tag + attribute names, no values) inside the new-chat area, and the page's inputs. */
const hooks = async (page: Page, act: () => Promise<void>): Promise<ReadonlyArray<string>> => {
  try {
    await act()
  } catch {
    return ["(the step failed)"]
  }
  return page.evaluate(() => {
    const own = [
      ...document.querySelectorAll("mw-new-conversation-container *, mws-message-compose *"),
    ]
    const tags = own.flatMap((e) => {
      const attrs = e.getAttributeNames().filter((n) => n.startsWith("data-e2e"))
      return attrs.length === 0 ? [] : [`${e.tagName.toLowerCase()}[${attrs.join(",")}]`]
    })
    const chips = document.querySelectorAll("mat-chip-row, mat-chip, [role='option']").length
    return [...new Set(tags), `chips-or-options:${chips}`]
  })
}

export interface ComposeProbe {
  /** Tag names on the page that look related to composing or sending. */
  readonly composeElements: ReadonlyArray<string>
  /** Structure of the compose area (tags, classes, attribute names; no text or values). */
  readonly composeSkeleton: string
  /** Editable fields: tag, relevant attribute names, aria-label cut to its first word. */
  readonly inputs: ReadonlyArray<string>
  /** Buttons inside the compose area, same format. */
  readonly buttons: ReadonlyArray<string>
  /** `data-e2e*` attribute names of the message-menu entries seen in the first conversations. */
  readonly messageMenuEntries: ReadonlyArray<string>
  readonly note: string
}

/**
 * Read-only look at composing and replying: open the first conversation and record the compose
 * area's structure (nothing is typed, nothing is sent), then open the message menu in the first
 * few conversations and record which entries exist (reply may only exist in RCS chats).
 */
export const probeComposeFlow = async (page: Page): Promise<ComposeProbe> => {
  const none: ComposeProbe = {
    composeElements: [],
    composeSkeleton: "",
    inputs: [],
    buttons: [],
    messageMenuEntries: [],
    note: "",
  }
  const item = page.locator(selectors.conversationItem).first()
  try {
    await item.waitFor({ state: "visible", timeout: 20_000 })
  } catch {
    return { ...none, note: "no conversation row became visible" }
  }
  const hrefs = await page
    .locator(selectors.conversationItem)
    .locator(selectors.conversationLink)
    .evaluateAll((els) => els.slice(0, 15).map((e) => e.getAttribute("href") ?? ""))
  const ids = hrefs.map(conversationIdFromHref).filter((i) => i !== "")
  const first = ids[0]
  if (first === undefined) return { ...none, note: "the first rows have no readable link" }

  await page.goto(`${BASE_URL}/${first}`, { waitUntil: "domcontentloaded" })
  await page
    .locator(selectors.messageRow)
    .first()
    .waitFor({ timeout: 20_000 })
    .catch(() => undefined)

  // Same serialized-callback constraint as in probeNewChatFlow: allowlist via evaluate argument.
  const found = await page.evaluate(
    ({ words }) => {
      const first = (v: string | null): string => {
        const text = (v ?? "").trim()
        if (text === "") return ""
        const parts = text.split(/\s+/)
        const word = parts[0] ?? ""
        if (word === "" || !words.includes(word.toLowerCase())) return "…"
        return parts.length === 1 ? word : `${word} …`
      }
      const describe = (e: Element): string =>
        `${e.tagName.toLowerCase()}[${e
          .getAttributeNames()
          .filter(
            (n) => n.startsWith("data-e2e") || ["contenteditable", "role", "type"].includes(n),
          )
          .join(",")};aria-label=${first(e.getAttribute("aria-label"))}]`
      const elements = [
        ...new Set(
          [...document.querySelectorAll("*")]
            .map((e) => e.tagName.toLowerCase())
            .filter((t) => /compose|input|send/.test(t)),
        ),
      ]
      const fields = [
        ...document.querySelectorAll("textarea, input, [contenteditable], [role='textbox']"),
      ]
      const last = fields[fields.length - 1]
      const root =
        document.querySelector("mws-message-compose, mws-compose") ??
        last?.closest("[class*='compose' i], [class*='input' i]") ??
        last?.parentElement?.parentElement ??
        null
      root?.setAttribute("data-gm-probe", "")
      return {
        elements,
        inputs: fields.map(describe),
        buttons: root === null ? [] : [...root.querySelectorAll("button")].map(describe),
      }
    },
    { words: UI_ACTION_WORDS },
  )
  const composeSkeleton = await page.evaluate(readSkeleton, "[data-gm-probe]")

  const entries = new Set<string>()
  let failed = 0
  for (const id of ids) {
    try {
      await page.goto(`${BASE_URL}/${id}`, { waitUntil: "domcontentloaded" })
      // Reply may only be offered on incoming messages: probe the newest one of those.
      const row = page
        .locator(selectors.messageRow)
        .filter({ hasNot: page.locator(selectors.messageOutgoing) })
        .last()
      await row.waitFor({ timeout: 15_000 })
      await row.hover()
      await row.locator(selectors.messageMenuButton).first().click({ force: true, timeout: 3_000 })
      await page.locator(PANEL).first().waitFor({ state: "visible", timeout: 3_000 })
      // `.locator(PANEL).locator("button")`: "PANEL button" would only bind to the last alternative
      const attrs = await page
        .locator(PANEL)
        .locator("button")
        .evaluateAll((bs) =>
          bs.flatMap((b) => b.getAttributeNames().filter((n) => n.startsWith("data-e2e"))),
        )
      attrs.forEach((a) => entries.add(a))
      await page.keyboard.press("Escape")
    } catch {
      failed += 1 // this conversation has no usable message menu; try the next one
    }
  }
  return {
    composeElements: found.elements,
    composeSkeleton,
    inputs: found.inputs,
    buttons: found.buttons,
    messageMenuEntries: [...entries],
    note: `nothing was typed or sent; message menu opened in ${ids.length - failed} of ${ids.length} conversations`,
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
    // Serialized-callback constraint again: the allowlist arrives as the evaluate argument and
    // the redaction is the same inline logic as in the other probes (empty stays empty).
    const rowControls = await row.evaluate(
      (el, { words }) =>
        [...el.querySelectorAll("button, [role='button'], [mat-icon-button]")].map((b) => {
          const text = (b.getAttribute("aria-label") ?? "").trim()
          const parts = text.split(/\s+/)
          const word = parts[0] ?? ""
          const label =
            text === ""
              ? ""
              : !words.includes(word.toLowerCase())
                ? "…"
                : parts.length === 1
                  ? word
                  : `${word} …`
          const attrs = b.getAttributeNames().filter((n) => n.startsWith("data-e2e"))
          return `${b.tagName.toLowerCase()}[aria-label=${label};${attrs.join(",")}]`
        }),
      { words: UI_ACTION_WORDS },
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
