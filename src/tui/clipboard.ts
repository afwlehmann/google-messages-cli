import { spawn } from "node:child_process"

/** OSC 52 escape sequence: asks the terminal itself to put `text` on the clipboard. */
export const osc52 = (text: string): string =>
  `\x1b]52;c;${Buffer.from(text, "utf8").toString("base64")}\x07`

/** Clipboard programs to try, in order, for a platform (`process.platform`). */
export const clipboardCommands = (
  platform: string,
): ReadonlyArray<readonly [string, ReadonlyArray<string>]> =>
  platform === "darwin"
    ? [["pbcopy", []]]
    : platform === "win32"
      ? [["clip", []]]
      : [
          ["wl-copy", []],
          ["xclip", ["-selection", "clipboard"]],
          ["xsel", ["--clipboard", "--input"]],
        ]

const pipeTo = (command: string, args: ReadonlyArray<string>, text: string): Promise<boolean> =>
  new Promise((resolve) => {
    const child = spawn(command, [...args], { stdio: ["pipe", "ignore", "ignore"] })
    child.on("error", () => resolve(false))
    child.on("close", (code) => resolve(code === 0))
    child.stdin.on("error", () => resolve(false))
    child.stdin.end(text)
  })

/**
 * Copy `text` to the system clipboard; falls back to OSC 52 (works over SSH in terminals that
 * allow it). Resolves to the method used, or `undefined` when nothing could be tried.
 */
export const copyToClipboard = async (text: string): Promise<"command" | "osc52"> => {
  const results = await clipboardCommands(process.platform).reduce<Promise<boolean>>(
    async (prev, [cmd, args]) => (await prev) || pipeTo(cmd, args, text),
    Promise.resolve(false),
  )
  if (results) return "command"
  process.stdout.write(osc52(text))
  return "osc52"
}
