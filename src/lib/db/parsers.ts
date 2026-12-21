// Runtime values of the column types that drivers disagree on. Shared by node-postgres and
// PGlite so tests see what production sees. Keyed by Postgres type oid.
import pg from 'pg'

const parseTimestamptz = pg.types.getTypeParser(pg.types.builtins.TIMESTAMPTZ)

export const typeParsers = {
  // date: 'YYYY-MM-DD' string, never a Date. The app compares dates as strings.
  1082: (value: string) => value,
  // timestamptz: ISO string in UTC, as the app's types and client props expect.
  1184: (value: string): string => parseTimestamptz(value).toISOString(),
  // numeric: number, as the app already gets it from Supabase.
  1700: (value: string) => Number(value),
  // int8 (count() and friends): string, the node-postgres default.
  20: (value: string) => value,
}
