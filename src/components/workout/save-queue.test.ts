import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail, ok, type Result } from '@/lib/result'
import type { SaveSetInput } from '@/lib/services/sessions'
import { createSaveQueue } from './save-queue'

vi.mock('@/app/actions/sessions', () => ({ saveSet: vi.fn() }))

const start = (setId: string): SaveSetInput => ({ setId, startedAt: '2026-03-10T10:00:00Z' })
const rest = (setId: string): SaveSetInput => ({ setId, restEndedAt: '2026-03-10T10:05:00Z' })

/** A browser asks before unloading when the event gets cancelled. */
const warns = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

describe('save queue', () => {
  const save = vi.fn<(input: SaveSetInput) => Promise<Result<unknown>>>()
  let queue: ReturnType<typeof createSaveQueue>

  beforeEach(() => {
    vi.useFakeTimers()
    save.mockReset().mockResolvedValue(ok(null))
    queue = createSaveQueue(save, { delays: [10, 20], timeoutMs: 1000 })
  })

  afterEach(() => {
    queue.clear()
    vi.useRealTimers()
  })

  const offline = () => save.mockRejectedValue(new Error('offline'))
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

  it('retries with backoff, then reports the failure and keeps the save', async () => {
    offline()
    queue.enqueue(start('a'))
    await wait(0)
    expect(save).toHaveBeenCalledTimes(1)
    await wait(9)
    expect(save).toHaveBeenCalledTimes(1)
    await wait(1)
    expect(save).toHaveBeenCalledTimes(2)
    expect(queue.snapshot().failed.size).toBe(0)
    await wait(20)
    expect(save).toHaveBeenCalledTimes(3)
    await wait(60_000)
    expect(save).toHaveBeenCalledTimes(3)
    expect([...queue.snapshot().failed]).toEqual([['a', 'unavailable']])
    expect(queue.pending('a')).toEqual([start('a')])
  })

  it('keeps the order of one set and does not hold up the others', async () => {
    save.mockImplementation(async (input) => (input.setId === 'a' ? fail('unavailable') : ok(null)))
    queue.enqueue(start('a'))
    queue.enqueue(rest('a'))
    queue.enqueue(start('b'))
    await wait(100)
    expect(save.mock.calls.filter(([i]) => i.setId === 'a').every(([i]) => 'startedAt' in i)).toBe(true)
    expect(queue.pending('b')).toEqual([])

    save.mockReset().mockResolvedValue(ok(null))
    queue.retry()
    await wait(0)
    expect(save.mock.calls.map(([i]) => i)).toEqual([start('a'), rest('a')])
    expect(queue.snapshot().failed.size).toBe(0)
  })

  it('does not retry by itself what waiting cannot fix', async () => {
    save.mockResolvedValue(fail('unauthenticated'))
    queue.enqueue(start('a'))
    await wait(60_000)
    expect(save).toHaveBeenCalledTimes(1)
    expect(queue.snapshot().failed.get('a')).toBe('unauthenticated')
  })

  it('counts a request that never answers as failed', async () => {
    save.mockReturnValue(new Promise(() => {}))
    queue.enqueue(start('a'))
    await wait(3030)
    expect(queue.snapshot().failed.get('a')).toBe('unavailable')
  })

  it('flush sends at once and says whether everything was saved', async () => {
    offline()
    queue.enqueue(start('a'))
    await wait(0)
    await expect(queue.flush(['a'])).resolves.toBe(false)
    expect(queue.pending('a')).toHaveLength(1)

    save.mockResolvedValue(ok(null))
    await expect(queue.flush(['a', 'other'])).resolves.toBe(true)
    expect(queue.pending('a')).toEqual([])
  })

  it('warns before leaving only while something is unsaved', async () => {
    expect(warns()).toBe(false)
    offline()
    queue.enqueue(start('a'))
    expect(warns()).toBe(true)
    await wait(100)
    expect(warns()).toBe(true)
    save.mockResolvedValue(ok(null))
    queue.retry()
    await wait(0)
    expect(warns()).toBe(false)
  })
})
