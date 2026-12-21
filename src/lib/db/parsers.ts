// Runtime values of the column types that drivers disagree on. Shared by node-postgres and
// PGlite so tests see what production sees. Keyed by Postgres type oid.
export const typeParsers = {
  // date: 'YYYY-MM-DD' string, never a Date. The app compares dates as strings.
  1082: (value: string) => value,
  // numeric: number, as the app already gets it from Supabase.
  1700: (value: string) => Number(value),
  // int8 (count() and friends): string, the node-postgres default.
  20: (value: string) => value,
}

// timestamptz keeps the default of both drivers: a Date.
