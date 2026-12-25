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
 * Parse the output of the user's contacts command: one `name<TAB>number` per line (a person with
 * several numbers simply has several lines; further columns are ignored; blank lines and lines
 * starting with `#` are skipped).
 */
export const parseContacts = (output: string, countryCode: string | undefined): ParsedContacts => {
  const lines = output.split(/\r?\n/).filter((line) => line.trim() !== "" && !line.startsWith("#"))
  const parsed = lines.map((line): Contact | undefined => {
    const [name = "", phone = ""] = line.split("\t")
    const number = toInternational(phone.trim(), countryCode)
    return name.trim() === "" || number === undefined ? undefined : { name: name.trim(), number }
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

/** `number<TAB>name` lines for shell completion (the number is what gets inserted). */
export const formatCompletions = (contacts: ReadonlyArray<Contact>): string =>
  contacts.map((c) => `${c.number}\t${c.name}`).join("\n")
