import { Effect } from "effect"
import { SelectorNotFound } from "./Domain.js"

/**
 * Run a Playwright interaction, mapping any failure (timeout, missing element) to
 * `SelectorNotFound`. Logs the step and selector (never page content) at debug level.
 */
export const dom = <A>(step: string, selector: string, run: () => Promise<A>) =>
  Effect.logDebug("dom", step, selector).pipe(
    Effect.andThen(
      Effect.tryPromise({
        try: run,
        catch: () => new SelectorNotFound({ step, selector }),
      }),
    ),
    Effect.tap(() => Effect.logDebug("dom ok", step)),
    Effect.tapError(() => Effect.logError("dom FAILED", step, selector)),
  )
