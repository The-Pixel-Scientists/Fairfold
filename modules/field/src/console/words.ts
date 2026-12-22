// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dates, lengths of time and statuses in the words the screens use.

import type { TagTone } from '@pixel-scientists/ui';

import type { Submission, SubmissionStatus } from '../contracts/index.ts';
import type { HeldStatus } from './phone/held.ts';

const days = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-04-01` as "Wed 1 April 2026". */
export function formatDay(day: string): string {
  const at = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(at.getTime()) ? day : days.format(at).replace(',', '');
}

/** A moment in the organisation's time, such as "1 Apr 2026, 14:05". */
export const formatMoment = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(
    new Date(iso),
  );

/** `2026-04` as "Apr" or, in full, "April 2026". */
export const formatMonth = (month: string, full = false): string =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    ...(full ? { month: 'long', year: 'numeric' } : { month: 'short' }),
  }).format(new Date(`${month}-01T00:00:00Z`));

export const counted = (count: number, one: string, other: string): string =>
  `${count.toLocaleString('en-GB')} ${count === 1 ? one : other}`;

/** A length of time in one unit, such as "3 hours". */
export function formatMinutes(minutes: number): string {
  if (minutes < 1) return 'Under a minute';
  if (minutes < 90) return counted(Math.round(minutes), 'minute', 'minutes');
  if (minutes < 48 * 60) return counted(Math.round(minutes / 60), 'hour', 'hours');
  return counted(Math.round(minutes / (24 * 60)), 'day', 'days');
}

const DAY_MS = 86_400_000;

/** How long until `iso`, as "in 3 days". */
export function untilWords(iso: string, now: number): string {
  const left = Date.parse(iso) - now;
  if (left <= 0) return 'now';
  if (left < DAY_MS) return 'within a day';
  // Two clocks never quite agree, so seven days and a moment is still seven days.
  return `in ${counted(Math.ceil((left - DAY_MS / 24) / DAY_MS), 'day', 'days')}`;
}

export const heldWords: Readonly<Record<HeldStatus, { label: string; tone: TagTone }>> = {
  untouched: { label: 'Nothing added', tone: 'neutral' },
  started: { label: 'Not sent, still filling in', tone: 'warning' },
  ready: { label: 'Waiting to send', tone: 'info' },
  refused: { label: 'Could not be sent', tone: 'danger' },
};

export const statusWords: Readonly<Record<SubmissionStatus, { label: string; tone: TagTone }>> = {
  applied: { label: 'On the record', tone: 'success' },
  waiting: { label: 'Needs a choice', tone: 'warning' },
  discarded: { label: 'Not used', tone: 'neutral' },
};

export const outcomeWords: Readonly<Record<Submission['changed'][number]['outcome'], string>> = {
  applied: 'Put on the record',
  waiting: 'Waiting for a choice',
  kept_phone: "Clashed, and the phone's answer was kept",
  kept_record: "Clashed, and the record's answer was kept",
  rewritten: 'Clashed, and a new answer was written',
};
