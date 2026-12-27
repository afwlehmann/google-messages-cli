import { describe, expect, it } from "vitest"
import {
  completionEntries,
  formatCompletionEntries,
  resolveRecipient,
  formatContacts,
  parseContacts,
  searchContacts,
  toInternational,
  type Contact,
} from "./Contacts.js"

const book: ReadonlyArray<Contact> = [
  { name: "Maria Meier", number: "+491701234567" },
  { name: "Marius Müller", number: "+491701112223" },
  { name: "Anna Maria Schmidt", number: "+493023125000" },
  { name: "Bob", number: "+441234567890" },
]

describe("toInternational", () => {
  it("keeps international numbers and cleans separators", () => {
    expect(toInternational("+49 170 1234567", undefined)).toBe("+491701234567")
    expect(toInternational("+49 (170) 123-45.67", undefined)).toBe("+491701234567")
  })

  it("turns 00 into +", () => {
    expect(toInternational("0049 170 1234567", undefined)).toBe("+491701234567")
  })

  it("converts national numbers only with a configured country code", () => {
    expect(toInternational("0170 1234567", "+49")).toBe("+491701234567")
    expect(toInternational("0170 1234567", undefined)).toBeUndefined()
  })

  it("rejects things that are not numbers", () => {
    for (const bad of ["", "Alice", "12345", "+49", "+49abc"]) {
      expect(toInternational(bad, "+49"), bad).toBeUndefined()
    }
  })
})

describe("parseContacts", () => {
  it("reads name<TAB>number lines", () => {
    const { contacts, skipped } = parseContacts(
      "Maria Meier\t+49 170 1234567\nBob\t+44 1234 567890\n",
      undefined,
    )
    expect(contacts).toEqual([
      { name: "Maria Meier", number: "+491701234567" },
      { name: "Bob", number: "+441234567890" },
    ])
    expect(skipped).toBe(0)
  })

  it("keeps several numbers of one person, ignores extra columns, comments and blank lines", () => {
    const { contacts } = parseContacts(
      "# my book\n\nMaria\t+491701234567\tmobile\nMaria\t+493023125000\twork\r\n",
      undefined,
    )
    expect(contacts.map((c) => c.number)).toEqual(["+491701234567", "+493023125000"])
  })

  it("drops duplicates and counts unusable lines instead of guessing", () => {
    const { contacts, skipped } = parseContacts(
      "A\t+491701234567\nA\t+49 170 1234567\nNoNumber\t\nB\t0170 1\n\t+491701234567\nnotab\n",
      undefined,
    )
    expect(contacts).toEqual([{ name: "A", number: "+491701234567" }])
    expect(skipped).toBe(4)
  })

  it("uses the country code for national numbers", () => {
    expect(parseContacts("A\t0170 1234567", "+49").contacts).toEqual([
      { name: "A", number: "+491701234567" },
    ])
  })

  it("strips control characters (ESC, C1, bidi) from names, terminal injection cannot survive", () => {
    const { contacts, skipped } = parseContacts(
      "Evil\u001b[31m\t+491701234567\n\u009BAn\u202Eya\t+493023125000\n",
      undefined,
    )
    expect(contacts).toEqual([
      { name: "Evil[31m", number: "+491701234567" },
      { name: "Anya", number: "+493023125000" },
    ])
    expect(skipped).toBe(0)
  })

  it("leaves normal names and numbers unchanged while sanitizing", () => {
    expect(parseContacts("Maria Meier\t+49 170 1234567", undefined).contacts).toEqual([
      { name: "Maria Meier", number: "+491701234567" },
    ])
  })

  it("still counts a line whose name is only control characters as skipped", () => {
    const { contacts, skipped } = parseContacts("\u001b\u009B\t+491701234567\n", undefined)
    expect(contacts).toEqual([])
    expect(skipped).toBe(1)
  })
})

describe("searchContacts", () => {
  const names = (q: string) => searchContacts(book, q).map((c) => c.name)

  it("matches nothing for an empty query", () => {
    expect(names("")).toEqual([])
    expect(names("   ")).toEqual([])
  })

  it("ignores case and diacritics and ranks prefix matches first", () => {
    expect(names("mar")).toEqual(["Maria Meier", "Marius Müller", "Anna Maria Schmidt"])
    expect(names("MULLER")).toEqual(["Marius Müller"])
  })

  it("requires every token to match", () => {
    expect(names("maria s")).toEqual(["Anna Maria Schmidt"])
    expect(names("maria x")).toEqual([])
  })

  it("matches digits against the number, whatever the formatting", () => {
    expect(names("170 123")).toEqual(["Maria Meier"])
    expect(names("+49 30")).toEqual(["Anna Maria Schmidt"])
  })

  it("lists every number of a person", () => {
    const two: ReadonlyArray<Contact> = [
      { name: "Maria", number: "+491701234567" },
      { name: "Maria", number: "+493023125000" },
    ]
    expect(searchContacts(two, "maria").map((c) => c.number)).toEqual([
      "+491701234567",
      "+493023125000",
    ])
  })
})

describe("formatting", () => {
  it("prints name<TAB>number and number<TAB>name", () => {
    expect(formatContacts(book.slice(0, 2))).toBe(
      "Maria Meier\t+491701234567\nMarius Müller\t+491701112223",
    )
    expect(formatCompletionEntries([{ value: "+491701234567", description: "Maria Meier" }])).toBe(
      "+491701234567\tMaria Meier",
    )
  })
})

describe("resolveRecipient", () => {
  const people: ReadonlyArray<Contact> = [
    ...book,
    { name: "Maria Meier", number: "+493023125000" },
    { name: "Frieda Test", number: "+4915112345678" },
  ]

  it("accepts a number as typed", () => {
    expect(resolveRecipient(people, "+49 170 1234567")).toEqual({
      _tag: "Number",
      number: "+491701234567",
    })
  })

  it("resolves an exact name (any case, any diacritics) with exactly one number", () => {
    expect(resolveRecipient(people, "frieda test")).toEqual({
      _tag: "Contact",
      name: "Frieda Test",
      number: "+4915112345678",
    })
    expect(resolveRecipient(people, "MARIUS MULLER")).toMatchObject({ _tag: "Contact" })
  })

  it("never resolves a partial name", () => {
    expect(resolveRecipient(people, "Frieda")).toEqual({ _tag: "Unknown" })
    expect(resolveRecipient(people, "Bo")).toEqual({ _tag: "Unknown" })
    expect(resolveRecipient(people, "")).toEqual({ _tag: "Unknown" })
  })

  it("reports every number of a name that has several", () => {
    expect(resolveRecipient(people, "Maria Meier")).toEqual({
      _tag: "Ambiguous",
      name: "Maria Meier",
      numbers: ["+491701234567", "+493023125000"],
    })
  })

  it("treats duplicate entries of one number as unambiguous", () => {
    const dup: ReadonlyArray<Contact> = [
      { name: "Bob", number: "+441234567890" },
      { name: "bob", number: "+441234567890" },
    ]
    expect(resolveRecipient(dup, "Bob")).toMatchObject({ _tag: "Contact" })
  })
})

describe("completionEntries", () => {
  it("offers the name of a contact gm new can resolve, described by the number", () => {
    expect(completionEntries(book, "bob")).toEqual([{ value: "Bob", description: "+441234567890" }])
  })

  it("offers numbers for a query made of digits", () => {
    expect(completionEntries(book, "+4930")).toEqual([
      { value: "+493023125000", description: "Anna Maria Schmidt" },
    ])
  })

  it("offers every number of a name that is not unique, instead of the name", () => {
    const two: ReadonlyArray<Contact> = [
      { name: "Maria", number: "+491701234567" },
      { name: "Maria", number: "+493023125000" },
      { name: "Marius", number: "+491701112223" },
    ]
    expect(completionEntries(two, "mar")).toEqual([
      { value: "+491701234567", description: "Maria" },
      { value: "+493023125000", description: "Maria" },
      { value: "Marius", description: "+491701112223" },
    ])
  })

  it("offers nothing for an empty query", () => {
    expect(completionEntries(book, "")).toEqual([])
  })
})
