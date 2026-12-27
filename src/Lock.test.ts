import { spawnSync } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { BrowserLaunchError } from "./Domain.js"
import {
  parseLockOwner,
  parseServerInfo,
  processAlive,
  processElapsedSeconds,
  profileLock,
} from "./Browser.js"

let root: string
let profile: string

// The recycled-pid checks read process ages through `ps`; the Nix build sandbox has no ps,
// so they can only run where the identity check works at all.
const psWorks = (await processElapsedSeconds(process.pid)) !== undefined

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "gm-lock-"))
  profile = join(root, "profile")
})
afterEach(() => rm(root, { recursive: true, force: true }))

/** A pid that certainly belongs to no running process. */
const deadPid = (): number => {
  const pid = spawnSync("true").pid
  if (pid === undefined || processAlive(pid)) throw new Error("no dead pid available")
  return pid
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Run `n` contenders for the lock; returns the highest number of simultaneous holders seen. */
const contend = async (n: number, attempts = 60): Promise<number> => {
  const state = { inside: 0, max: 0 }
  await Promise.all(
    Array.from({ length: n }, () =>
      Effect.runPromise(
        Effect.scoped(
          profileLock(profile, process.pid, attempts).pipe(
            Effect.andThen(
              Effect.promise(async () => {
                state.inside += 1
                state.max = Math.max(state.max, state.inside)
                await sleep(25)
                state.inside -= 1
              }),
            ),
          ),
        ),
      ),
    ),
  )
  return state.max
}

describe("profileLock", () => {
  it("lets exactly one holder in at a time, however many contend", async () => {
    expect(await contend(8)).toBe(1)
  })

  it("is released after use, so the next run can take it", async () => {
    await contend(1)
    expect(await contend(1)).toBe(1)
  })

  it("breaks a lock whose owner died, without ever admitting two holders", async () => {
    await mkdir(`${profile}.lock`, { recursive: true })
    await writeFile(join(`${profile}.lock`, "pid"), String(deadPid()))
    // several waiters find the same stale lock at once: only one may break it and take it
    expect(await contend(6)).toBe(1)
  })

  it("keeps waiting while the owner is alive and then fails fast", async () => {
    await mkdir(`${profile}.lock`, { recursive: true })
    await writeFile(join(`${profile}.lock`, "pid"), String(process.pid))
    const error = await Effect.runPromise(
      Effect.flip(Effect.scoped(profileLock(profile, process.pid, 2))),
    )
    expect(error).toBeInstanceOf(BrowserLaunchError)
    expect(String(error.cause)).toMatch(/Timed out/)
  })

  it("is not blocked forever by a crashed lock breaker", async () => {
    await mkdir(`${profile}.lock`, { recursive: true })
    await writeFile(join(`${profile}.lock`, "pid"), String(deadPid()))
    await mkdir(`${profile}.lock.break`, { recursive: true }) // left behind by a dead breaker
    await expect(
      // age the guard beyond the 10 s limit by touching it far in the past
      (async () => {
        const past = new Date(Date.now() - 60_000)
        const { utimes } = await import("node:fs/promises")
        await utimes(`${profile}.lock.break`, past, past)
        return contend(2)
      })(),
    ).resolves.toBe(1)
  })

  it.skipIf(!psWorks)(
    "breaks a lock whose live owner is much younger than its recorded start time (recycled pid)",
    async () => {
      // This (alive) test process recorded as lock owner 400 days ago: the pid must have been
      // recycled, so the lock is stale even though the pid is alive.
      await mkdir(`${profile}.lock`, { recursive: true })
      await writeFile(
        join(`${profile}.lock`, "pid"),
        `${process.pid} ${Date.now() - 400 * 24 * 3_600_000}`,
      )
      expect(await contend(1)).toBe(1)
    },
  )
})

describe("parseLockOwner", () => {
  it("reads the current `<pid> <startedAt>` format", () => {
    expect(parseLockOwner("123 1700000000000")).toEqual({ pid: 123, startedAt: 1_700_000_000_000 })
  })

  it("reads the old `<pid>` format without a start time", () => {
    expect(parseLockOwner("123")).toEqual({ pid: 123, startedAt: undefined })
    expect(parseLockOwner("123\n")).toEqual({ pid: 123, startedAt: undefined })
  })

  it("treats garbage as no owner", () => {
    for (const bad of ["", "0", "abc", "abc 123", "123 abc", "1 2 3", "-5"]) {
      expect(parseLockOwner(bad), JSON.stringify(bad)).toBeUndefined()
    }
  })
})

describe("parseServerInfo", () => {
  it("accepts the file `gm serve` writes", () => {
    expect(parseServerInfo('{"pid":123,"keepSession":false}')).toEqual({
      pid: 123,
      keepSession: false,
    })
  })

  it("accepts the optional startedAt (pid-reuse identity check)", () => {
    expect(parseServerInfo('{"pid":123,"keepSession":false,"startedAt":1700000000000}')).toEqual({
      pid: 123,
      keepSession: false,
      startedAt: 1_700_000_000_000,
    })
    expect(parseServerInfo('{"pid":123,"keepSession":false,"startedAt":"x"}')).toBeUndefined()
  })

  it("treats anything malformed as no server", () => {
    for (const bad of [
      "",
      "nope",
      "{}",
      '{"pid":"1","keepSession":true}',
      '{"pid":0,"keepSession":true}',
      '{"pid":5}',
    ]) {
      expect(parseServerInfo(bad), bad).toBeUndefined()
    }
  })
})
