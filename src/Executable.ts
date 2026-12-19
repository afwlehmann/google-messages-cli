/** Installed Chromium-based browsers, in order of preference. */
export const browserCandidates: ReadonlyArray<string> = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
]

/**
 * Pick the browser executable: `GOOGLE_MESSAGES_CHROMIUM` wins, otherwise the first candidate
 * that exists. Pure: the environment and the file-existence check are passed in.
 */
export const findBrowser = (
  env: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean,
): string | undefined => env["GOOGLE_MESSAGES_CHROMIUM"] ?? browserCandidates.find(exists)
