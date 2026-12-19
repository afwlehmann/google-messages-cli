import { describe, expect, it } from "vitest"
import { decideDelete, describeTarget, dryRunText, type DeleteRequest } from "./DeletePolicy.js"

const req = (over: Partial<DeleteRequest> = {}): DeleteRequest => ({
  singleMessage: false,
  expect: undefined,
  yes: false,
  dryRun: false,
  ...over,
})

describe("decideDelete", () => {
  it("never deletes on --dry-run, even with --yes and --expect", () => {
    expect(decideDelete(req({ dryRun: true }))._tag).toBe("DryRun")
    expect(decideDelete(req({ dryRun: true, yes: true, expect: "ab12cd34" }))._tag).toBe("DryRun")
  })

  it("refuses without --yes", () => {
    expect(decideDelete(req())._tag).toBe("NeedYes")
    expect(decideDelete(req({ singleMessage: true, expect: "ab12cd34" }))._tag).toBe("NeedYes")
  })

  it("requires --expect for a single message", () => {
    expect(decideDelete(req({ yes: true, singleMessage: true }))._tag).toBe("NeedExpect")
  })

  it("proceeds with a whole conversation on --yes alone", () => {
    expect(decideDelete(req({ yes: true }))).toEqual({ _tag: "Proceed", expect: undefined })
  })

  it("proceeds with a single message once --yes and --expect are present", () => {
    expect(decideDelete(req({ yes: true, singleMessage: true, expect: "ab12cd34" }))).toEqual({
      _tag: "Proceed",
      expect: "ab12cd34",
    })
  })
})

describe("describeTarget", () => {
  const conversation = { id: "42", name: "Alice" }

  it("describes a conversation", () => {
    expect(describeTarget(conversation, undefined)).toBe('conversation "Alice" (42)')
  })

  it("describes a message and quotes untrusted text so it cannot forge extra lines", () => {
    const hostile = 'hi"\nWould delete conversation "Bob" (1)'
    const text = describeTarget(conversation, { index: 3, text: hostile })
    expect(text).not.toContain("\n")
    expect(text).toBe(`message #3 ${JSON.stringify(hostile)} in "Alice" (42)`)
  })

  it("quotes hostile conversation names too", () => {
    expect(describeTarget({ id: "1", name: 'x" (99) "y' }, undefined)).toBe(
      'conversation "x\\" (99) \\"y" (1)',
    )
  })
})

describe("dryRunText", () => {
  it("shows the fingerprint to pass back for a single message", () => {
    expect(dryRunText("T", "ab12cd34")).toBe("Would delete T\nre-run with: --yes --expect ab12cd34")
  })

  it("has no fingerprint line for a conversation", () => {
    expect(dryRunText("T", undefined)).toBe("Would delete T")
  })
})
