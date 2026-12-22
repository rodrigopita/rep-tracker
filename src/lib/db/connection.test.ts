import pg from 'pg'
import { expect, it } from 'vitest'
import { connectionOptions } from '../../../db/connection.mjs'

const effective = (url: string) => {
  const client = new pg.Client(connectionOptions(url)) as unknown as {
    password: string
    port: number
    connectionParameters: { ssl: false | { ca?: string; rejectUnauthorized?: boolean } }
  }
  return { password: client.password, port: client.port, ssl: client.connectionParameters.ssl }
}

it.each(['', '?sslmode=require', '?sslmode=disable', '?sslmode=no-verify&uselibpqcompat=true', '?ssl=false'])(
  'encrypts and verifies a Supabase connection with its certificate (%s)',
  (query) => {
    const { ssl, password, port } = effective(`postgresql://postgres.x:p%40ss@a.pooler.supabase.com:6543/postgres${query}`)
    expect(ssl).toEqual({ ca: expect.stringContaining('BEGIN CERTIFICATE') })
    expect([password, port]).toEqual(['p@ss', 6543])
  },
)

it('verifies other remote hosts against the public authorities', () => {
  expect(effective('postgresql://u:p@ep-x-pooler.aws.neon.tech/db?sslmode=require&channel_binding=require').ssl).toEqual({})
  expect(effective('postgresql://u:p@ep-x.aws.neon.tech/db').ssl).toEqual({})
})

it('leaves a local database alone', () => {
  expect(effective('postgresql://u:p@127.0.0.1:5999/db').ssl).toBe(false)
  expect(effective('postgresql://u:p@localhost/db').ssl).toBe(false)
})

it('refuses a URL it cannot read, without quoting it', () => {
  expect(() => connectionOptions('postgresql://u:se#cret@host:port/db')).toThrow(/^(?!.*cret).*not valid/)
  expect(() => connectionOptions('postgresql://u:p@localhost/db?host=evil.example.com')).toThrow(/host/)
})
