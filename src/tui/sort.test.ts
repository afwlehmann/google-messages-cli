import { describe, expect, it } from "vitest"
import { Conversation } from "../Domain.js"
import { describeSort, sortConversations } from "./sort.js"

const c = (id: string, name: string) =>
  new Conversation({ id, name, snippet: "", timestamp: "", unread: false })

const source = [c("1", "bob"), c("2", "Álvaro"), c("3", "Alice"), c("4", "Bob")]
const ids = (xs: ReadonlyArray<Conversation>) => xs.map((x) => x.id)

describe("sortConversations", () => {
  it("keeps the page order for time and reverses it for oldest first", () => {
    expect(ids(sortConversations(source, { by: "time", reverse: false }))).toEqual([
      "1",
      "2",
      "3",
      "4",
    ])
    expect(ids(sortConversations(source, { by: "time", reverse: true }))).toEqual([
      "4",
      "3",
      "2",
      "1",
    ])
  })

  it("sorts by name ignoring case and accents, stable for equal names", () => {
    expect(ids(sortConversations(source, { by: "name", reverse: false }))).toEqual([
      "3",
      "2",
      "1",
      "4",
    ])
  })

  it("reverses a name sort", () => {
    expect(ids(sortConversations(source, { by: "name", reverse: true }))).toEqual([
      "4",
      "1",
      "2",
      "3",
    ])
  })

  it("does not mutate its input", () => {
    const copy = [...source]
    sortConversations(source, { by: "name", reverse: true })
    expect(source).toEqual(copy)
  })

  it("describes each ordering", () => {
    expect(describeSort({ by: "time", reverse: false })).toBe("date ↓ newest first")
    expect(describeSort({ by: "name", reverse: true })).toBe("name ↓ Z–A")
  })
})
