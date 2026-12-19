export interface Layout {
  readonly columns: number
  /** Outer height of the list/message panes (border included). */
  readonly paneRows: number
  /** Rows of content that fit inside a pane. */
  readonly pageSize: number
  /** Outer height of the debug panel (0 = hidden) and the log lines inside it. */
  readonly debugRows: number
  readonly debugLines: number
}

/**
 * Split the terminal between panes, status line and (with `--debug`) the log panel. One row is
 * left unused: Ink repaints the whole screen, with flicker, once its output is as tall as the
 * terminal. Pure: the terminal size is passed in by the view shell.
 */
export const layoutFor = (rows: number, columns: number, debug: boolean): Layout => {
  const height = Math.max(10, rows)
  const debugRows = debug ? Math.min(10, Math.max(4, Math.floor(height / 3))) : 0
  const paneRows = Math.max(3, height - 2 - debugRows)
  return {
    columns: Math.max(40, columns),
    paneRows,
    pageSize: paneRows - 2,
    debugRows,
    debugLines: Math.max(0, debugRows - 2),
  }
}

/** Is the 1-based terminal row `y` inside the debug panel? (panes, status line, then panel) */
export const inLogPanel = (layout: Layout, y: number): boolean =>
  layout.debugRows > 0 && y >= layout.paneRows + 2 && y <= layout.paneRows + 1 + layout.debugRows
