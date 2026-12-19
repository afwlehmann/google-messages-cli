/**
 * Terminal cell width of one character. Wide (CJK, emoji) characters take two cells; combining
 * marks, variation selectors and zero-width joiners take none. Deliberately conservative: when
 * unsure we over-count, so text never spills over a border.
 */
const cellWidth = (ch: string): number => {
  const cp = ch.codePointAt(0) ?? 0
  if (cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x0300 && cp <= 0x036f)) return 0
  return cp >= 0x1100 && (cp <= 0x115f || (cp >= 0x2e80 && cp <= 0xa4cf) || cp >= 0xac00) ? 2 : 1
}

export const textWidth = (text: string): number =>
  Array.from(text).reduce((w, ch) => w + cellWidth(ch), 0)

/** Cut `text` to at most `width` cells, ending in "…" when something was dropped. */
export const fit = (text: string, width: number): string => {
  if (width <= 0) return ""
  if (textWidth(text) <= width) return text
  const chars = Array.from(text)
  const keep = chars.reduce<{ out: string; w: number; done: boolean }>(
    (acc, ch) =>
      acc.done || acc.w + cellWidth(ch) > width - 1
        ? { ...acc, done: true }
        : { out: acc.out + ch, w: acc.w + cellWidth(ch), done: false },
    { out: "", w: 0, done: false },
  )
  return `${keep.out}…`
}
