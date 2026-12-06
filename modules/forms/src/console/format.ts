// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Times as docs/CONTENT-STYLE.md writes them ("2 February 2027 at 9am"). The
// API holds UTC; people enter and read the funder's own time zone, which
// each function takes, and UK time where none is given.

const ZONE = 'Europe/London';
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const formats = new Map<string, Intl.DateTimeFormat>();

/** The format for a zone, made once. A zone this browser does not know is read as UK time. */
function zoned(zone: string): Intl.DateTimeFormat {
  let format = formats.get(zone);
  if (format === undefined) {
    const options = {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    } as const;
    try {
      format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: zone });
    } catch {
      format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: ZONE });
    }
    formats.set(zone, format);
  }
  return format;
}

function partsOf(utcMs: number, zone: string): Record<string, number> {
  return Object.fromEntries(
    zoned(zone)
      .formatToParts(new Date(utcMs))
      .filter(({ type }) => type !== 'literal')
      .map(({ type, value }) => [type, Number(value)]),
  );
}

/** How far the zone is ahead of UTC at that moment, in milliseconds; negative when it is behind. */
function offsetAt(utcMs: number, zone: string): number {
  const p = partsOf(utcMs, zone);
  return (
    Date.UTC(p.year ?? 0, (p.month ?? 1) - 1, p.day, p.hour, p.minute) -
    Math.floor(utcMs / 60_000) * 60_000
  );
}

/** "9am", "5:30pm", "12pm" for noon. */
export function clock(hours: number, minutes: number): string {
  const hour = hours % 12 === 0 ? 12 : hours % 12;
  const past = minutes === 0 ? '' : `:${String(minutes).padStart(2, '0')}`;
  return `${String(hour)}${past}${hours < 12 ? 'am' : 'pm'}`;
}

/** "2 February 2027 at 9am", in the funder's zone. */
export function formatMoment(iso: string, zone: string = ZONE): string {
  const p = partsOf(Date.parse(iso), zone);
  const month = MONTHS[(p.month ?? 1) - 1] ?? '';
  return `${String(p.day)} ${month} ${String(p.year)} at ${clock(p.hour ?? 0, p.minute ?? 0)}`;
}

/** What a date and time box holds for a UTC moment: `2027-02-02T09:00` in the funder's zone. Empty for none. */
export function toUkInput(iso: string | null, zone: string = ZONE): string {
  if (iso === null) return '';
  const p = partsOf(Date.parse(iso), zone);
  const two = (value: number | undefined) => String(value).padStart(2, '0');
  return `${String(p.year)}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}`;
}

/**
 * The UTC moment for a time typed in the funder's zone, as the API takes it, or null
 * for text that is not a date and time. A time the clocks skip is read as an
 * hour later; one they repeat, as the first of the two.
 */
export function fromUkInput(local: string, zone: string = ZONE): string | null {
  const match = LOCAL.exec(local);
  if (match === null) return null;
  const [year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0] = match
    .slice(1)
    .map((part) => Number(part || 0));
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const guess = asUtc - offsetAt(asUtc, zone);
  const utc = asUtc - offsetAt(guess, zone);
  return new Date(utc).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
