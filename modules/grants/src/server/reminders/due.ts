// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When reminders fall due. Times are instants; the round's own time zone
// (grants.round.timezone) is used only to step whole calendar days, so a
// reminder keeps its local clock time across a change to or from summer
// time. A draft's reminders are counted back from its effective closing time
// (effectiveClosingTime(), never worked out again here); a review's forward
// from when it was assigned; a progress report's forward from 9am, in the
// round's zone, on the day it was due, which is a date with no time of its
// own. Europe/London is the zone where none is given.

import { MAX_OVERDUE_REMINDERS } from '../../contracts/index.ts';

const DAY_MS = 86_400_000;

/** The zone a caller that names none counts in. */
export const DEFAULT_ZONE = 'Europe/London';

const clocks = new Map<string, Intl.DateTimeFormat>();
const dates = new Map<string, Intl.DateTimeFormat>();

function clockIn(zone: string): Intl.DateTimeFormat {
  let clock = clocks.get(zone);
  if (clock === undefined) {
    clock = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23',
    });
    clocks.set(zone, clock);
  }
  return clock;
}

/** The wall clock in `zone` at `at`, read as if it were UTC. */
function wallClock(at: Date, zone: string): number {
  const parts = clockIn(zone).formatToParts(at);
  const p = Object.fromEntries(parts.map((part) => [part.type, +part.value]));
  const n = (type: string): number => p[type] ?? 0;
  return (
    Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) +
    at.getUTCMilliseconds()
  );
}

/** The instant whose wall clock in `zone` reads `wall`; a time that does not exist moves forward. */
function fromWallClock(wall: number, zone: string): Date {
  const guess = wall - (wallClock(new Date(wall), zone) - wall);
  return new Date(wall - (wallClock(new Date(guess), zone) - guess));
}

/** `at` moved by whole calendar days in `zone`, negative for earlier, at the same clock time there. */
export function addZonedDays(at: Date, days: number, zone = DEFAULT_ZONE): Date {
  return fromWallClock(wallClock(at, zone) + days * DAY_MS, zone);
}

/** The date in `zone` at `at`, `YYYY-MM-DD`. */
export function zonedDate(at: Date, zone = DEFAULT_ZONE): string {
  let format = dates.get(zone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dates.set(zone, format);
  }
  return format.format(at);
}

/** 9am in `zone` on `date`, `YYYY-MM-DD`. */
export function zonedMorning(date: string, zone = DEFAULT_ZONE): Date {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  return fromWallClock(Date.UTC(year, month - 1, day, 9), zone);
}

/**
 * The latest date anywhere at `at`: a day no zone has reached yet cannot
 * have a report past due, so a scan may read up to this date and let each
 * round's own zone decide.
 */
export const latestDate = (at: Date) => zonedDate(at, 'Pacific/Kiritimati');

/** One reminder that falls due: its occurrence key and when. */
export interface Due {
  readonly occurrence: number;
  readonly dueAt: Date;
}

/** A draft's reminders: one for each number of days before it closes, keyed by that number. */
export function draftDue(
  closesAt: Date,
  daysBefore: readonly number[],
  zone = DEFAULT_ZONE,
): Due[] {
  return daysBefore.map((days) => ({
    occurrence: days,
    dueAt: addZonedDays(closesAt, -days, zone),
  }));
}

/** An assignment's reminders: the first after `afterDays`, then one every `everyDays`, keyed 1, 2, 3. */
export function reviewDue(
  assignedAt: Date,
  afterDays: number,
  everyDays: number,
  zone = DEFAULT_ZONE,
): Due[] {
  return Array.from({ length: MAX_OVERDUE_REMINDERS }, (_, index) => ({
    occurrence: index + 1,
    dueAt: addZonedDays(assignedAt, afterDays + index * everyDays, zone),
  }));
}

/**
 * A late progress report's reminders to its grantee: the day after it was
 * due, then one every `everyDays`, keyed 1, 2, 3. The days match the ladder,
 * where a report one day late is overdue.
 */
export function reportDue(dueOn: string, everyDays: number, zone = DEFAULT_ZONE): Due[] {
  return Array.from({ length: MAX_OVERDUE_REMINDERS }, (_, index) => ({
    occurrence: index + 1,
    dueAt: addZonedDays(zonedMorning(dueOn, zone), 1 + index * everyDays, zone),
  }));
}

/**
 * The one notice to a grantee, keyed 1, the morning a report opens for
 * writing: its round's due-soon days before its due date, where the ladder
 * puts it on due soon.
 */
export function openDue(dueOn: string, dueSoonDays: number, zone = DEFAULT_ZONE): Due[] {
  return [{ occurrence: 1, dueAt: addZonedDays(zonedMorning(dueOn, zone), -dueSoonDays, zone) }];
}

/** The one notice to staff, keyed 1, the day a report reaches its round's escalate step. */
export function escalationDue(
  dueOn: string,
  escalateAfterDays: number,
  zone = DEFAULT_ZONE,
): Due[] {
  return [
    {
      occurrence: 1,
      dueAt: addZonedDays(zonedMorning(dueOn, zone), escalateAfterDays, zone),
    },
  ];
}

/**
 * What to do when `now` finds some reminders due: send the latest one due
 * and record any earlier one as superseded, so a setting switched on late or
 * a worker outage never sends a run of emails.
 */
export function plan(
  due: readonly Due[],
  now: Date,
): { readonly send: number | null; readonly superseded: readonly number[] } {
  const reached = due.filter(({ dueAt }) => dueAt <= now).sort((a, b) => +b.dueAt - +a.dueAt);
  const [latest, ...earlier] = reached;
  return {
    send: latest?.occurrence ?? null,
    superseded: earlier.map(({ occurrence }) => occurrence),
  };
}
