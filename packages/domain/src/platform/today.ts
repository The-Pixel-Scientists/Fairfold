// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own day (#239). A server that compares a date with "today"
// takes today where the funder is, never in UTC: for a funder in Auckland or
// Los Angeles the UTC day is wrong for half of every day, and for one in the
// UK it changes an hour late all summer.

/** Today's date, `YYYY-MM-DD`, in `timeZone`. An unknown zone falls back to UTC. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** `date` (`YYYY-MM-DD`) moved by whole days, forward or back, on the calendar. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * `date` (`YYYY-MM-DD`) moved by whole months, forward or back. A day the
 * month does not have becomes its last: a month after 31 January is 28 or 29
 * February.
 */
export function addMonths(date: string, months: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last)))
    .toISOString()
    .slice(0, 10);
}
