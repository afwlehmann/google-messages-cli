export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const

/** Frame for a monotonically increasing tick; wraps around. */
export const spinnerFrame = (tick: number): string =>
  SPINNER_FRAMES[
    ((tick % SPINNER_FRAMES.length) + SPINNER_FRAMES.length) % SPINNER_FRAMES.length
  ] ?? "…"
