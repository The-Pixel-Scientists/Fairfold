// SPDX-License-Identifier: AGPL-3.0-or-later
//
// States, dates and an organisation's own lists in the words the screens use.

import {
  formatDay as writeDay,
  formatNumber,
  momentWords,
  wallClock,
} from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';

import type {
  AppointmentState,
  CaseAppointment,
  CaseListItem,
  CaseListName,
  CaseLists,
  CaseState,
  CopyExemption,
  FlagLevel,
  GoalState,
  OutcomeResult,
} from '../contracts/index.ts';

interface Word {
  label: string;
  tone: TagTone;
}

export const stateWords: Readonly<Record<CaseState, Word>> = {
  referred: { label: 'To decide', tone: 'warning' },
  waiting: { label: 'Waiting to start', tone: 'info' },
  open: { label: 'Open', tone: 'success' },
  closed: { label: 'Closed', tone: 'neutral' },
  declined: { label: 'Turned down', tone: 'neutral' },
};

export const flagWords: Readonly<Record<FlagLevel, Word & { hint: string }>> = {
  note: { label: 'To note', tone: 'info', hint: 'Worth knowing before you contact them.' },
  caution: {
    label: 'Take care',
    tone: 'warning',
    hint: 'Changes how or where you work with them.',
  },
  serious: {
    label: 'Serious',
    tone: 'danger',
    hint: 'Someone may come to harm. The safeguarding lead can filter for these.',
  },
};

export const goalWords: Readonly<Record<GoalState, Word>> = {
  active: { label: 'Working on it', tone: 'info' },
  met: { label: 'Met', tone: 'success' },
  partly_met: { label: 'Partly met', tone: 'warning' },
  not_met: { label: 'Not met', tone: 'neutral' },
  dropped: { label: 'No longer wanted', tone: 'neutral' },
};

export const appointmentWords: Readonly<Record<AppointmentState, Word>> = {
  booked: { label: 'Booked', tone: 'info' },
  attended: { label: 'Came', tone: 'success' },
  missed: { label: 'Did not come', tone: 'warning' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const resultWords: Readonly<Record<OutcomeResult, Word>> = {
  reached: { label: 'Reached', tone: 'success' },
  partly: { label: 'Partly reached', tone: 'warning' },
  not_reached: { label: 'Not reached', tone: 'neutral' },
};

export const exemptionWords: Readonly<Record<CopyExemption, string>> = {
  serious_harm: 'It could cause serious harm to someone',
  about_others: 'It cannot be given without telling them about someone else',
  crime: 'It would get in the way of preventing or detecting a crime',
  legal_advice: 'It is confidential legal advice',
  other: 'Another reason in law',
};

/** A code in the organisation's own words; the code itself if its list has lost it. */
export const labelOf = (lists: CaseLists, list: CaseListName, code: string): string =>
  lists[list].find((item) => item.code === code)?.label ??
  // The database ends a case with this reason when the person is erased.
  (code === 'erased' ? 'Their details were erased' : code);

/** What a list offers now, with the one already chosen kept in it even when it is put away. */
export const offered = (
  lists: CaseLists,
  list: CaseListName,
  chosen?: string,
): readonly CaseListItem[] => lists[list].filter(({ code, inUse }) => inUse || code === chosen);

const SHORT = { day: 'numeric', month: 'short', year: 'numeric' } as const;

/** `2026-04-01` as "1 Apr 2026". */
export const formatDay = (day: string): string => writeDay(day, SHORT);

/** A moment in the organisation's time, such as "Wed 1 Apr 2026 at 2:05pm". */
export function formatMoment(iso: string, timeZone: string): string {
  const at = new Date(iso);
  const day = writeDay(wallClock(at, timeZone), { weekday: 'short', ...SHORT });
  return `${day} at ${momentWords(at, timeZone, undefined, true).time}`;
}

/** `2026-04` as "Apr" or, in full, "April 2026". */
export const formatMonth = (month: string, full = false): string =>
  writeDay(`${month}-01`, full ? { month: 'long', year: 'numeric' } : { month: 'short' });

/** What became of the reminder of an appointment, or null where none has gone. */
export function reminderWords(
  { reminder, startsAt }: Pick<CaseAppointment, 'reminder' | 'startsAt'>,
  timeZone: string,
): string | null {
  if (reminder === null) return null;
  const moved = reminder.startsAt !== startsAt;
  if (reminder.state === 'waiting') return moved ? null : 'Reminder on its way';
  if (reminder.state === 'failed') return moved ? null : 'Reminder could not be sent';
  return moved
    ? `Reminded of the old time, ${formatMoment(reminder.startsAt, timeZone)}`
    : `Reminder sent ${formatDay(wallClock(new Date(reminder.at), timeZone).slice(0, 10))}`;
}

/** How long before an appointment a service reminds people, such as "2 days before". */
export const daysBefore = (days: number): string =>
  days === 1 ? 'the day before' : `${formatNumber(days)} days before`;

/** Whether somebody is reminded of their appointments, which takes a yes from them and the service. */
export function agreementWords(agreed: boolean, reminderDays: number | null): string {
  if (!agreed) return reminderDays === null ? '' : 'Not agreed, so none are sent';
  return reminderDays === null
    ? 'Agreed, but this service sends none'
    : `Agreed, emailed ${daysBefore(reminderDays)}`;
}

export const counted = (count: number, one: string, other: string): string =>
  `${formatNumber(count)} ${count === 1 ? one : other}`;

const DAY_MS = 86_400_000;

/** Whole days from one day to another; below nought when `to` is earlier. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** A due date against today: "due today", "3 days late", "due 4 May 2027". */
export function dueWords(due: string, today: string): { text: string; late: boolean } {
  const left = daysBetween(today, due);
  if (left < 0) return { text: `${counted(-left, 'day', 'days')} late`, late: true };
  if (left === 0) return { text: 'Due today', late: false };
  if (left === 1) return { text: 'Due tomorrow', late: false };
  return { text: `Due ${formatDay(due)}`, late: false };
}

/** An age in whole years on `today`. */
export function ageOn(bornOn: string, today: string): number {
  const years = Number(today.slice(0, 4)) - Number(bornOn.slice(0, 4));
  return today.slice(5) < bornOn.slice(5) ? years - 1 : years;
}
