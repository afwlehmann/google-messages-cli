import { describe, expect, it } from "vitest"
import {
  formatCompletions,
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
    expect(formatCompletions(book.slice(0, 1))).toBe("+491701234567\tMaria Meier")
  })
})
