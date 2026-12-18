import { Effect } from "effect"
import { SelectorNotFound } from "./Domain.js"

/** Run a Playwright interaction, mapping any failure (timeout, missing element) to `SelectorNotFound`. */
export const dom = <A>(step: string, selector: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: () => new SelectorNotFound({ step, selector }),
  })
