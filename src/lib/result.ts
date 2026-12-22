// What services and server actions return. Shared by server and browser code.
export type ErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'invalid'
  | 'unavailable'

export type Result<T = null> = { ok: true; data: T } | { ok: false; code: ErrorCode }

export const ok = <T>(data: T) => ({ ok: true as const, data })
export const fail = (code: ErrorCode) => ({ ok: false as const, code })

/** For client code: an action call that never arrives (offline, 500) is a failure too. */
export async function attempt<T>(call: Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await call
  } catch {
    return fail('unavailable')
  }
}
