/** Mouse reporting (xterm SGR mode) so a click on the log panel can copy the logs. */
export const MOUSE_ON = "\x1b[?1000h\x1b[?1006h"
export const MOUSE_OFF = "\x1b[?1006l\x1b[?1000l"

export interface Click {
  /** 1-based terminal column and row. */
  readonly x: number
  readonly y: number
}

// ESC [ < button ; x ; y M   (press; a trailing `m` is the release)
const SGR = /\x1b\[<(\d+);(\d+);(\d+)([Mm])/g

/** Every plain left-button press in a chunk of terminal input (wheel, drag, modifiers ignored). */
export const parseClicks = (data: string): ReadonlyArray<Click> =>
  [...data.matchAll(SGR)].flatMap((m) =>
    m[1] === "0" && m[4] === "M" ? [{ x: Number(m[2]), y: Number(m[3]) }] : [],
  )

/** True when `input` (as delivered to a key handler) is a mouse report, not typing. */
export const isMouseReport = (input: string): boolean => /^\x1b?\[<\d+;\d+;\d+[Mm]$/.test(input)
