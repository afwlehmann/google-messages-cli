import { stripControl } from "./Parse.js"
import { normalizePhone } from "./SendPolicy.js"

/** One entry of the user's own address book: a display name and an international number. */
export interface Contact {
  readonly name: string
  readonly number: string
}

export interface ParsedContacts {
  readonly contacts: ReadonlyArray<Contact>
  /** Lines that had no name or no usable number: counted, never guessed at. */
  readonly skipped: number
}

/**
 * Turn an address-book number into the international form `gm new` needs. `0049…` becomes
 * `+49…`; a national number (`0170…`) is only converted when the user configured their country
 * code, otherwise it is unusable (we never guess a country).
 */
export const toInternational = (
  raw: string,
  countryCode: string | undefined,
): string | undefined => {
  const compact = raw.replace(/[\s\-./()]/g, "")
  const plus = compact.startsWith("00") ? `+${compact.slice(2)}` : compact
  if (plus.startsWith("+")) return normalizePhone(plus)
  if (plus.startsWith("0") && countryCode !== undefined) {
    return normalizePhone(`${countryCode}${plus.slice(1)}`)
  }
  return undefined
}

const unique = (contacts: ReadonlyArray<Contact>): ReadonlyArray<Contact> =>
  contacts.filter(
    (c, i) => contacts.findIndex((o) => o.name === c.name && o.number === c.number) === i,
  )

/**
 * A contact name is shown in terminals (`gm contacts`, shell completions), so it must carry no
 * control characters (ESC/C1, stripped by `stripControl`) and no Unicode bidi overrides — both
 * would let a hostile address-book entry disguise or inject output. Whitespace at the edges goes too.
 */
const sanitizeName = (name: string): string =>
  stripControl(name.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "")).trim()

/**
 * Parse the output of the user's contacts command: one `name<TAB>number` per line (a person with
 * several numbers simply has several lines; further columns are ignored; blank lines and lines
 * starting with `#` are skipped). Names are stripped of control characters (ESC, C1, …), so a
 * hostile entry cannot inject escape sequences into `gm contacts` output or shell completions.
 */
export const parseContacts = (output: string, countryCode: string | undefined): ParsedContacts => {
  const lines = output.split(/\r?\n/).filter((line) => line.trim() !== "" && !line.startsWith("#"))
  const parsed = lines.map((line): Contact | undefined => {
    const [name = "", phone = ""] = line.split("\t")
    const number = toInternational(phone.trim(), countryCode)
    const cleanName = sanitizeName(name)
    return cleanName === "" || number === undefined ? undefined : { name: cleanName, number }
  })
  const contacts = parsed.flatMap((c) => (c === undefined ? [] : [c]))
  return { contacts: unique(contacts), skipped: parsed.length - contacts.length }
}

/** Lower case, without diacritics, so "mueller" and "Müller" can find each other's typing style. */
const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

const digitsOf = (text: string): string => text.replace(/\D/g, "")

/** 0 = name starts with the query, 1 = a word does, 2 = anywhere (all tokens must match). */
const rank = (name: string, tokens: ReadonlyArray<string>): number | undefined => {
  const folded = fold(name)
  if (!tokens.every((t) => folded.includes(t))) return undefined
  if (folded.startsWith(tokens[0] ?? "")) return 0
  const words = folded.split(/\s+/)
  return tokens.every((t) => words.some((w) => w.startsWith(t))) ? 1 : 2
}

/**
 * Fuzzy lookup for completion: every space separated token of the query must appear in the name
 * (any case, any diacritics), or a query made of digits must appear in the number. Best matches
 * first, then by name. An empty query matches nothing, so completion only starts once you type.
 */
export const searchContacts = (
  contacts: ReadonlyArray<Contact>,
  query: string,
): ReadonlyArray<Contact> => {
  const trimmed = query.trim()
  if (trimmed === "") return []
  if (/^[+\d\s\-./()]+$/.test(trimmed) && digitsOf(trimmed) !== "") {
    const wanted = digitsOf(trimmed)
    return contacts.filter((c) => digitsOf(c.number).includes(wanted))
  }
  const tokens = fold(trimmed).split(/\s+/)
  return contacts
    .flatMap((c) => {
      const r = rank(c.name, tokens)
      return r === undefined ? [] : [{ c, r }]
    })
    .sort(
      (a, b) =>
        a.r - b.r || a.c.name.localeCompare(b.c.name) || a.c.number.localeCompare(b.c.number),
    )
    .map(({ c }) => c)
}

/** `name<TAB>number` lines, the same format the contacts command produces. */
export const formatContacts = (contacts: ReadonlyArray<Contact>): string =>
  contacts.map((c) => `${c.name}\t${c.number}`).join("\n")

export type Recipient =
  | { readonly _tag: "Number"; readonly number: string }
  | { readonly _tag: "Contact"; readonly name: string; readonly number: string }
  /** The name has several different numbers: the caller must name one of them. */
  | { readonly _tag: "Ambiguous"; readonly name: string; readonly numbers: ReadonlyArray<string> }
  | { readonly _tag: "Unknown" }

/**
 * Decide who a `gm new` argument means: an international number as typed, or the EXACT (any
 * case, any diacritics) name of one address-book entry. Never a partial match: sending to a
 * guessed person cannot be undone.
 */
export const resolveRecipient = (contacts: ReadonlyArray<Contact>, input: string): Recipient => {
  const number = normalizePhone(input)
  if (number !== undefined) return { _tag: "Number", number }
  const wanted = fold(input.trim())
  if (wanted === "") return { _tag: "Unknown" }
  const same = contacts.filter((c) => fold(c.name) === wanted)
  const numbers = [...new Set(same.map((c) => c.number))]
  const [first] = same
  if (first === undefined) return { _tag: "Unknown" }
  const [only] = numbers
  return numbers.length === 1 && only !== undefined
    ? { _tag: "Contact", name: first.name, number: only }
    : { _tag: "Ambiguous", name: first.name, numbers }
}

export interface CompletionEntry {
  /** What the shell inserts. */
  readonly value: string
  /** What the shell shows next to it. */
  readonly description: string
}

/**
 * Candidates for shell completion of `gm new`. A query made of digits offers numbers; a text
 * query offers the contact's name when `gm new` can resolve it (exactly one number) and its
 * number otherwise. Each is described by the other half. Nothing for an empty query.
 */
export const completionEntries = (
  contacts: ReadonlyArray<Contact>,
  query: string,
): ReadonlyArray<CompletionEntry> => {
  const byNumber = (c: Contact): CompletionEntry => ({ value: c.number, description: c.name })
  const byName = (c: Contact): CompletionEntry =>
    resolveRecipient(contacts, c.name)._tag === "Contact"
      ? { value: c.name, description: c.number }
      : byNumber(c)
  const digitsOnly = /^[+\d\s\-./()]+$/.test(query.trim())
  const entries = searchContacts(contacts, query).map(digitsOnly ? byNumber : byName)
  return [...new Map(entries.map((e) => [e.value, e])).values()]
}

/** `value<TAB>description` lines, the format every shell completion script reads. */
export const formatCompletionEntries = (entries: ReadonlyArray<CompletionEntry>): string =>
  entries.map((e) => `${e.value}\t${e.description}`).join("\n")
