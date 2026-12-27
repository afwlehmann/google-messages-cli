import { describe, expect, it } from "vitest"
import { render } from "ink-testing-library"
import { initialState, key, update, type State } from "./state.js"
import { layoutFor } from "./layout.js"
import { View } from "./run.js"

const book = [
  { name: "Maria Meier", number: "+491701234567" },
  { name: "Bob", number: "+441234567890" },
]

const newNumberPrompt = (contacts: State["contacts"]): State =>
  update({ ...initialState, loading: false, contacts }, {
    _tag: "Key",
    key: key({ input: "i" }),
    pageSize: 10,
  } as const)[0]

const frame = (state: State): string => {
  const instance = render(
    <View state={state} layout={layoutFor(24, 100, false)} logs={undefined} />,
  )
  const output = instance.lastFrame() ?? ""
  instance.unmount()
  return output
}

describe("new chat prompt view", () => {
  it("always shows the prompt, the hint and the candidate list", () => {
    const output = frame(newNumberPrompt(book))
    expect(output).toContain("number> ")
    expect(output).toContain("New chat: type a name or a number")
    expect(output).toContain("Maria Meier  +491701234567")
    expect(output).toContain("Bob  +441234567890")
  })

  it("filters the candidate list while typing", () => {
    const typed = [..."bob"].reduce<State>(
      (s, input) => update(s, { _tag: "Key", key: key({ input }), pageSize: 10 } as const)[0],
      newNumberPrompt(book),
    )
    expect(typed.input).toBe("bob")
    const output = frame(typed)
    expect(output).toContain("Bob  +441234567890")
    expect(output).not.toContain("Maria Meier")
  })

  it("says so when there is no address book", () => {
    const output = frame(newNumberPrompt([]))
    expect(output).toContain("No address book configured")
    expect(output).toContain("New chat: phone number like +491701234567")
  })
})
