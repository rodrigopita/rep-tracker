import 'server-only'
import { withUser, type UserTransaction } from '@/lib/db'
import { fail, type ErrorCode, type Result } from '@/lib/result'
import type { SessionUser } from '@/lib/session'

const SQLSTATE_CODES: Record<string, ErrorCode> = {
  '23503': 'conflict', // foreign key violation
  '23505': 'conflict', // unique violation
  '42501': 'forbidden', // row level security
}

/**
 * Runs a service operation as the signed-in user, in one transaction. A thrown error
 * rolls it back and becomes a failure; a returned failure does not roll back.
 */
export async function asUser<T>(
  user: SessionUser | null,
  operation: string,
  fn: (trx: UserTransaction, user: SessionUser) => Promise<Result<T>>,
): Promise<Result<T>> {
  if (!user) return fail('unauthenticated')

  try {
    return await withUser(user.userId, (trx) => fn(trx, user))
  } catch (error) {
    // Messages and details can quote row values, so only identifiers are logged.
    const { name, code, constraint } = error as { name?: string; code?: string; constraint?: string }
    const failure = SQLSTATE_CODES[code ?? ''] ?? 'unavailable'
    console.error('Database error:', { operation, name, code, constraint })
    return fail(failure)
  }
}
