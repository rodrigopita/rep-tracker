// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { middleware } from '@/middleware'
import { devAuthEnabled } from './dev-auth'
import { getSessionUser } from '.'

const jar = vi.hoisted(() => new Set<string>())
const supabaseUser = vi.hoisted(() => ({ current: null as object | null }))
vi.mock('next/headers', () => ({ cookies: async () => ({ has: (n: string) => jar.has(n) }) }))
vi.mock('@/lib/supabase-server', () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: supabaseUser.current } }) },
  }),
}))

afterEach(() => {
  vi.unstubAllEnvs()
  jar.clear()
  supabaseUser.current = null
})

const combinations = [undefined, '0', '1'].flatMap((DEV_AUTH) =>
  [undefined, '', '1'].flatMap((VERCEL) =>
    ['development', 'test', 'production'].flatMap((NODE_ENV) =>
      [undefined, '1'].map((DEV_AUTH_E2E) => ({ DEV_AUTH, VERCEL, NODE_ENV, DEV_AUTH_E2E })),
    ),
  ),
)

describe('devAuthEnabled', () => {
  it.each(combinations)('%o', (env) => {
    if (env.DEV_AUTH !== '1') return expect(devAuthEnabled(env)).toBe(false)
    const refused =
      env.VERCEL !== undefined || (env.NODE_ENV === 'production' && env.DEV_AUTH_E2E !== '1')
    if (refused) expect(() => devAuthEnabled(env)).toThrow(/DEV_AUTH/)
    else expect(devAuthEnabled(env)).toBe(true)
  })
})

describe('Supabase provider', () => {
  it('returns null when signed out', async () => {
    expect(await getSessionUser()).toBeNull()
  })

  it('takes the id, the admin from the env var and the name fallbacks', async () => {
    vi.stubEnv('ADMIN_USER_ID', 'abc')
    const email = 'ana@example.com'
    supabaseUser.current = { id: 'abc', email, user_metadata: { full_name: 'Ana S' } }
    expect(await getSessionUser())
      .toEqual({ userId: 'abc', email, displayName: 'Ana S', isAdmin: true })

    supabaseUser.current = { id: 'other', email, user_metadata: { name: 'Ana' } }
    expect(await getSessionUser()).toMatchObject({ displayName: 'Ana', isAdmin: false })

    supabaseUser.current = { id: 'other', email, user_metadata: {} }
    expect(await getSessionUser()).toMatchObject({ displayName: 'ana' })
  })
})

describe('development provider', () => {
  const enable = () => {
    vi.stubEnv('DEV_AUTH', '1')
    vi.stubEnv('DEV_AUTH_USER_ID', '00000000-0000-4000-8000-000000000001')
    vi.stubEnv('DEV_AUTH_EMAIL', 'dev@example.com')
    vi.stubEnv('DEV_AUTH_ADMIN', '1')
  }

  it('signs in the env user only while the cookie is there', async () => {
    enable()
    expect(await getSessionUser()).toBeNull()
    jar.add('dev_auth')
    expect(await getSessionUser()).toEqual({
      userId: '00000000-0000-4000-8000-000000000001',
      email: 'dev@example.com',
      displayName: 'dev',
      isAdmin: true,
    })
  })

  it('fails without a user id, and on Vercel', async () => {
    enable()
    jar.add('dev_auth')
    vi.stubEnv('DEV_AUTH_USER_ID', '')
    await expect(getSessionUser()).rejects.toThrow('DEV_AUTH_USER_ID')
    vi.stubEnv('VERCEL', '1')
    await expect(getSessionUser()).rejects.toThrow('Vercel')
    await expect(middleware(new NextRequest('http://localhost/'))).rejects.toThrow('Vercel')
  })

  it('drives the middleware redirects', async () => {
    enable()
    const visit = async (path: string, cookie?: string) =>
      (await middleware(
        new NextRequest(`http://localhost${path}`, { headers: cookie ? { cookie } : {} }),
      )).headers.get('location')

    expect(await visit('/library')).toBe('http://localhost/login')
    expect(await visit('/login')).toBeNull()
    expect(await visit('/login', 'dev_auth=1')).toBe('http://localhost/')
    expect(await visit('/library', 'dev_auth=1')).toBeNull()
  })
})
