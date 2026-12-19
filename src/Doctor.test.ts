import { describe, expect, it } from "vitest"
import { formatDoctor, missingRequired, type SelectorCheck } from "./Doctor.js"
import { selectors, selectorScope, type SelectorName } from "./Selectors.js"
import { diffSkeleton, diffSkeletons } from "./Skeleton.js"

const check = (
  name: SelectorName,
  matches: number | undefined,
  scope = selectorScope[name],
): SelectorCheck => ({ name, selector: selectors[name], scope, matches })

describe("selectorScope", () => {
  it("classifies every selector exactly once", () => {
    expect(Object.keys(selectorScope).sort()).toEqual(Object.keys(selectors).sort())
  })

  it("requires the selectors the read and delete paths depend on", () => {
    const required = Object.entries(selectorScope)
      .filter(([, s]) => s === "list" || s === "thread")
      .map(([n]) => n)
    expect(required).toEqual(
      expect.arrayContaining(["conversationList", "conversationItem", "messageRow", "messageText"]),
    )
  })
})

describe("missingRequired", () => {
  it("flags required selectors with zero matches", () => {
    expect(missingRequired([check("conversationItem", 0), check("messageRow", 0)])).toEqual([
      "conversationItem",
      "messageRow",
    ])
  })

  it("treats a required selector that was not counted as missing", () => {
    expect(missingRequired([check("messageRow", undefined)])).toEqual(["messageRow"])
  })

  it("ignores optional, interactive and value selectors", () => {
    expect(
      missingRequired([
        check("conversationUnread", 0),
        check("menuDelete", undefined),
        check("messageOutgoing", undefined),
      ]),
    ).toEqual([])
  })

  it("is empty when everything required matches", () => {
    expect(missingRequired([check("conversationItem", 3), check("messageRow", 12)])).toEqual([])
  })
})

describe("formatDoctor", () => {
  it("labels each outcome and appends drift lines", () => {
    const text = formatDoctor(
      [
        check("conversationItem", 4),
        check("messageRow", 0),
        check("conversationUnread", 0),
        check("menuDelete", undefined),
      ],
      ["listItem - mws-x[a]"],
    )
    expect(text).toContain("ok (4)")
    expect(text).toContain("MISSING")
    expect(text).toContain("none (optional)")
    expect(text).toContain("not checked (interactive)")
    expect(text).toContain("Structure drift")
    expect(text).toContain("listItem - mws-x[a]")
  })

  it("omits the drift section when there is none", () => {
    expect(formatDoctor([check("conversationItem", 1)], [])).not.toContain("drift")
  })
})

describe("diffSkeleton", () => {
  const base = "mws-conversation-list-item[a]\n  a[href]\n  h3.name[]\n"

  it("is empty for identical structures", () => {
    expect(diffSkeleton(base, base)).toEqual([])
  })

  it("reports removed and added lines with their depth", () => {
    expect(
      diffSkeleton(base, "mws-conversation-list-item[a]\n  a[href]\n  span.title[]\n"),
    ).toEqual(["-   h3.name[]", "+   span.title[]"])
  })

  it("notices a changed attribute list and a repeated element", () => {
    expect(diffSkeleton("div[a]\n", "div[a,b]\n")).toEqual(["- div[a]", "+ div[a,b]"])
    expect(diffSkeleton("li[]\n", "li[]\nli[]\n")).toEqual(["+ li[]"])
  })

  it("labels which skeleton drifted", () => {
    expect(
      diffSkeletons(
        { listItem: "a[]\n", messageRow: "b[]\n" },
        { listItem: "a[]\n", messageRow: "c[]\n" },
      ),
    ).toEqual(["messageRow - b[]", "messageRow + c[]"])
  })
})
