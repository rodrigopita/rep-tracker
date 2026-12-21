// Set saves waiting to reach the server: in order per set, retried with backoff and never
// dropped. In memory only, so the browser warns before a reload or close would lose them.
// Outlives the workout screen, so navigating inside the app keeps them. (#51 stores them.)
import { saveSet } from '@/app/actions/sessions'
import { attempt, fail, type ErrorCode, type Result } from '@/lib/result'
import type { SaveSetInput } from '@/lib/services/sessions'

type Save = (input: SaveSetInput) => Promise<Result<unknown>>

export type SaveState = {
  /** Sets whose save gave up. It stays here until it goes through. */
  failed: ReadonlyMap<string, ErrorCode>
}

type Lane = {
  items: SaveSetInput[]
  running: Promise<void> | null
  attempts: number
  /** Ends the current backoff wait. */
  wake: (() => void) | null
}

export function createSaveQueue(
  save: Save,
  { delays = [1000, 3000, 8000], timeoutMs = 15_000 } = {},
) {
  const lanes = new Map<string, Lane>()
  const listeners = new Set<() => void>()
  let state: SaveState = { failed: new Map() }
  let flushing = 0

  const warn = (event: BeforeUnloadEvent) => {
    event.preventDefault()
    event.returnValue = '' // Safari and older Chrome need it
  }

  function setFailed(setId: string, code: ErrorCode | null) {
    if ((state.failed.get(setId) ?? null) === code) return
    const failed = new Map(state.failed)
    if (code) failed.set(setId, code)
    else failed.delete(setId)
    state = { failed }
    listeners.forEach((listener) => listener())
  }

  // A request that never answers is a failure too. Repeating a save is harmless.
  async function send(input: SaveSetInput) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<Result<unknown>>((resolve) => {
      timer = setTimeout(() => resolve(fail('unavailable')), timeoutMs)
    })
    const result = await Promise.race([attempt(save(input)), timeout])
    clearTimeout(timer)
    return result
  }

  async function drain(setId: string, lane: Lane) {
    while (lanes.get(setId) === lane && lane.items.length > 0) {
      const result = await send(lane.items[0])
      if (lanes.get(setId) !== lane) return
      if (result?.ok) {
        lane.items.shift()
        lane.attempts = 0
        setFailed(setId, null)
        continue
      }
      // An expired session or a missing row won't fix itself by waiting.
      const code = result?.code ?? 'unavailable'
      if (code !== 'unavailable' || lane.attempts >= delays.length) {
        setFailed(setId, code)
        return
      }
      const delay = delays[lane.attempts++]
      if (flushing) continue
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay)
        lane.wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
      lane.wake = null
    }
    if (lanes.get(setId) === lane) lanes.delete(setId)
    if (lanes.size === 0) window.removeEventListener('beforeunload', warn)
  }

  function start(setId: string, lane: Lane) {
    if (lane.running) return lane.running
    lane.attempts = 0
    lane.running = drain(setId, lane).finally(() => {
      lane.running = null
    })
    return lane.running
  }

  return {
    enqueue(input: SaveSetInput) {
      let lane = lanes.get(input.setId)
      if (!lane) lanes.set(input.setId, (lane = { items: [], running: null, attempts: 0, wake: null }))
      lane.items.push(input)
      window.addEventListener('beforeunload', warn)
      void start(input.setId, lane)
    },

    /** Saves not yet confirmed for a set, oldest first. */
    pending: (setId: string): readonly SaveSetInput[] => lanes.get(setId)?.items ?? [],

    /** Tries again everything that gave up or is waiting. */
    retry() {
      for (const [setId, lane] of lanes) {
        if (lane.wake) lane.wake()
        else void start(setId, lane)
      }
    },

    /** Sends what these sets still have, without waiting between tries. False if some stay unsaved. */
    async flush(setIds: readonly string[]) {
      flushing++
      try {
        await Promise.all(
          setIds.map((setId) => {
            const lane = lanes.get(setId)
            if (!lane) return
            lane.wake?.()
            return start(setId, lane)
          }),
        )
      } finally {
        flushing--
      }
      return setIds.every((setId) => !lanes.has(setId))
    },

    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    snapshot: () => state,

    /** Forgets everything. For tests. */
    clear() {
      for (const lane of lanes.values()) lane.wake?.()
      lanes.clear()
      state = { failed: new Map() }
      window.removeEventListener('beforeunload', warn)
    },
  }
}

export const setSaves = createSaveQueue(saveSet)

if (typeof window !== 'undefined') window.addEventListener('online', () => setSaves.retry())
