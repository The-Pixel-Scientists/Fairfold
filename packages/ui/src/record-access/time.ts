// SPDX-License-Identifier: AGPL-3.0-or-later

const DEFAULT_ZONE = 'Europe/London';

const formats = new Map<string, Intl.DateTimeFormat>();

/** The format for a zone, made once. A zone this browser does not know shows UK time. */
function formatFor(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (format === undefined) {
    const options = {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    } as const;
    try {
      format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone });
    } catch {
      format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: DEFAULT_ZONE });
    }
    formats.set(timeZone, format);
  }
  return format;
}

/**
 * `2027-01-20T15:20:00.000Z` as "20 January 2027, 3:20pm", on the wall clock
 * of `timeZone`: the funder's, or UK time where none is given.
 */
export function formatUkTime(iso: string, timeZone: string = DEFAULT_ZONE): string {
  const part = new Map(
    formatFor(timeZone)
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  const period = (part.get('dayPeriod') ?? '').toLowerCase();
  return `${part.get('day') ?? ''} ${part.get('month') ?? ''} ${part.get('year') ?? ''}, ${part.get('hour') ?? ''}:${part.get('minute') ?? ''}${period}`;
}

/**
 * What to call a time zone after a time: "UK time" for Europe/London, and
 * the zone's own name otherwise, as "Europe/Dublin time".
 */
export function zoneWords(timeZone: string = DEFAULT_ZONE): string {
  return timeZone === DEFAULT_ZONE ? 'UK time' : `${timeZone.replaceAll('_', ' ')} time`;
}
