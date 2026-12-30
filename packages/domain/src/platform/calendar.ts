// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Calendar files (iCalendar, RFC 5545), which every calendar app opens. A
// screen makes one from what it already shows, so nothing new is asked of the
// API and no calendar is ever read. A member's own calendar link (ADR 0093)
// answers with the same file. Each entry keeps the same id every time, so
// adding it again after a change moves the one a person has.
//
// A calendar is often shared, and kept by another company. An entry therefore
// never names somebody a record is about: it says what and when, and links to
// the page that says who.

import { wallClock } from './formats.ts';
import { addDays } from './today.ts';

/** When it is: two instants, or days on the wall calendar with the times if there are any. */
export type CalendarWhen =
  | { readonly startsAt: string; readonly endsAt: string }
  | {
      readonly startsOn: string;
      /** The last day, when it is not the first. */
      readonly endsOn?: string | null;
      /** `09:30`. Without it the entry takes the whole day. */
      readonly startsTime?: string | null;
      readonly endsTime?: string | null;
    };

export interface CalendarEntry {
  /** What the entry is of and the record's id, such as `shift-6f1c…`. The same each time. */
  readonly id: string;
  readonly title: string;
  readonly when: CalendarWhen;
  readonly place?: string;
  readonly notes?: string;
  /** The page it came from, in full. */
  readonly url?: string;
}

/** An entry whose page is a path in the console or the portal, under the organisation's address. */
export type PathCalendarEntry = Omit<CalendarEntry, 'url'> & { readonly to: string };

/** What a calendar that reads the file again by itself is told. */
export interface CalendarFeed {
  /** What the calendar app calls it. */
  readonly name: string;
  /** How often to read it again, which each app takes as a suggestion. */
  readonly everyHours: number;
  /**
   * The organisation's time zone. A calendar that reads a link by itself may
   * take a time with no zone as UTC, an hour out all summer, so with this each
   * time on the wall clock is written as the moment it is there.
   */
  readonly timeZone?: string;
}

export const CALENDAR_TYPE = 'text/calendar;charset=utf-8';

const LINE_OCTETS = 75;

/** 1 December 2026, in minutes, so a sequence number starts small. */
const FIRST_MINUTE = Date.UTC(2026, 11, 1) / 60_000;

/** Text as a property takes it: its own marks escaped, and no control character that is not a line break. */
const escaped = (text: string): string =>
  text
    .replace(/\r\n?/gu, '\n')
    .replace(/[^\P{Cc}\n]/gu, '')
    .replace(/[\\;,]/gu, (mark) => `\\${mark}`)
    .replace(/\n/gu, '\\n');

/** How many octets a character takes in UTF-8. */
function octetsOf(character: string): number {
  const code = character.codePointAt(0) ?? 0;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x1_0000 ? 3 : 4;
}

/** A long line folded on to more, each at most 75 octets and none cutting a character in two. */
function folded(line: string): string {
  const lines: string[] = [];
  let current = '';
  let octets = 0;
  for (const character of line) {
    const size = octetsOf(character);
    if (octets + size > LINE_OCTETS) {
      lines.push(current);
      // The space that marks a line carried on counts towards its length.
      current = ' ';
      octets = 1;
    }
    current += character;
    octets += size;
  }
  return [...lines, current].join('\r\n');
}

/** An instant as `20270116T093000Z`. */
const instant = (at: Date): string => `${at.toISOString().slice(0, 19).replace(/[-:]/gu, '')}Z`;

const day = (on: string): string => on.replaceAll('-', '');

/** A time with no zone, which a calendar shows as it stands wherever it is read. */
const wallTime = (on: string, time: string): string =>
  `${day(on)}T${time.slice(0, 5).replace(':', '')}00`;

/** The moment the wall clock of `timeZone` shows that day and time, or null where they are not a day and a time. */
function momentIn(timeZone: string, on: string, time: string): Date | null {
  const wall = Date.parse(`${on}T${time.slice(0, 5)}:00Z`);
  if (Number.isNaN(wall)) return null;
  const ahead = (at: number) => Date.parse(`${wallClock(at, timeZone)}Z`) - at;
  // Twice, because the clocks may change between the first guess and the answer.
  return new Date(wall - ahead(wall - ahead(wall)));
}

function whenLines(when: CalendarWhen, timeZone?: string): string[] {
  if ('startsAt' in when) {
    return [
      `DTSTART:${instant(new Date(when.startsAt))}`,
      `DTEND:${instant(new Date(when.endsAt))}`,
    ];
  }
  const { startsOn, startsTime = null, endsTime = null } = when;
  const endsOn = when.endsOn ?? startsOn;
  if (startsTime === null) {
    // The end is the first day after it. A whole day blocks nobody's time.
    return [
      `DTSTART;VALUE=DATE:${day(startsOn)}`,
      `DTEND;VALUE=DATE:${day(addDays(endsOn, 1))}`,
      'TRANSP:TRANSPARENT',
    ];
  }
  const from = timeZone === undefined ? null : momentIn(timeZone, startsOn, startsTime);
  if (from !== null && timeZone !== undefined) {
    const to = endsTime === null ? null : momentIn(timeZone, endsOn, endsTime);
    return [
      `DTSTART:${instant(from)}`,
      ...(to === null || to.getTime() <= from.getTime() ? [] : [`DTEND:${instant(to)}`]),
    ];
  }
  const start = wallTime(startsOn, startsTime);
  // An event over several days with no time to end would otherwise fill the nights between.
  const end = endsTime === null ? null : wallTime(endsOn, endsTime);
  return [`DTSTART:${start}`, ...(end === null || end <= start ? [] : [`DTEND:${end}`])];
}

/**
 * The calendar file for these entries. `host` is the console's or the
 * portal's own, and makes each entry's id its own among everyone's.
 */
export function calendarFile(
  entries: readonly CalendarEntry[],
  { host, now = new Date(), feed }: { host: string; now?: Date; feed?: CalendarFeed },
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//The Pixel Scientists//Fairfold//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...(feed === undefined
      ? []
      : [
          `NAME:${escaped(feed.name)}`,
          `X-WR-CALNAME:${escaped(feed.name)}`,
          `REFRESH-INTERVAL;VALUE=DURATION:PT${String(feed.everyHours)}H`,
          `X-PUBLISHED-TTL:PT${String(feed.everyHours)}H`,
        ]),
    ...entries.flatMap(({ id, title, when, place = '', notes = '', url }) => [
      'BEGIN:VEVENT',
      `UID:${escaped(`${id}@${host}`)}`,
      `DTSTAMP:${instant(now)}`,
      // Later files win over earlier ones, so an entry added again takes its new time.
      `SEQUENCE:${String(Math.floor(now.getTime() / 60_000) - FIRST_MINUTE)}`,
      ...whenLines(when, feed?.timeZone),
      `SUMMARY:${escaped(title)}`,
      ...(place === '' ? [] : [`LOCATION:${escaped(place)}`]),
      ...(notes === '' ? [] : [`DESCRIPTION:${escaped(notes)}`]),
      ...(url === undefined ? [] : [`URL:${url}`]),
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ];
  return `${lines.map(folded).join('\r\n')}\r\n`;
}
