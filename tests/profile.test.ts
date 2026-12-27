import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { prepareProfileDir } from "../src/Browser.js"

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gm-profile-"))
})
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))

/** Pure node tests for the strict profile-directory preparation (no browser involved). */
describe("prepareProfileDir", () => {
  it("rejects a symlink instead of chmodding through it", () => {
    const target = join(root, "target")
    mkdirSync(target)
    const link = join(root, "link")
    symlinkSync(target, link)
    expect(() => prepareProfileDir(link)).toThrow(/symlink/)
  })

  it("rejects an existing regular file", () => {
    const file = join(root, "file")
    writeFileSync(file, "not a directory")
    expect(() => prepareProfileDir(file)).toThrow(/not a directory/)
  })

  it("rejects a non-empty directory that is not a browser profile", () => {
    const dir = join(root, "foreign")
    mkdirSync(dir)
    writeFileSync(join(dir, "notes.txt"), "user data")
    expect(() => prepareProfileDir(dir)).toThrow(/does not look like a browser profile/)
  })

  it("accepts an empty directory and tightens its mode to 0700", () => {
    const dir = join(root, "empty")
    mkdirSync(dir, { mode: 0o755 })
    expect(() => prepareProfileDir(dir)).not.toThrow()
    expect(statSync(dir).mode & 0o777).toBe(0o700)
  })

  it("accepts a directory that already looks like a Chromium profile", () => {
    const dir = join(root, "chromium")
    mkdirSync(dir)
    writeFileSync(join(dir, "Local State"), "{}")
    expect(() => prepareProfileDir(dir)).not.toThrow()
    expect(statSync(dir).mode & 0o777).toBe(0o700)
  })

  it("creates a missing directory privately (0700)", () => {
    const dir = join(root, "fresh", "nested")
    expect(() => prepareProfileDir(dir)).not.toThrow()
    expect(statSync(dir).mode & 0o777).toBe(0o700)
  })
})
