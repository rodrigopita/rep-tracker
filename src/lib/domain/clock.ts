// The app's only source of calendar dates. A date is a YYYY-MM-DD string in
// Brasília time; an instant (Date or timestamptz) has to be converted here.

const TIME_ZONE = 'America/Sao_Paulo'

const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** The Brasília date on which an instant falls. */
export function toBrasiliaDate(instant: Date | string): string {
  const parts = formatter.formatToParts(new Date(instant))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function today(now: Date = new Date()): string {
  return toBrasiliaDate(now)
}

// Arithmetic runs on UTC midnight, so the machine's time zone never enters.
function atUtcMidnight(date: string): Date {
  return new Date(`${date}T00:00:00Z`)
}

export function addDays(date: string, days: number): string {
  const d = atUtcMidnight(date)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** The Sunday that opens the week of a date. */
export function startOfWeek(date: string): string {
  return addDays(date, -atUtcMidnight(date).getUTCDay())
}
