// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How assessment is put in words, so the pages and the tests say the same
// thing. Colour only ever backs the words up.

import type { TagTone } from '@pixel-scientists/ui';
import {
  dateFormatOf,
  formatDay as formatCalendarDay,
  formatNumber,
  numberFormatOf,
} from '@pixel-scientists/domain/platform';

import { assignmentStatuses } from '../../contracts/index.ts';
import type { AssignmentStatus, ReviewSummary, Withheld } from '../../contracts/index.ts';

/** "1 reviewer", "3 reviewers". */
export function countOf(count: number, one: string, other = `${one}s`): string {
  return `${formatNumber(count)} ${count === 1 ? one : other}`;
}

/** The name of a member, or what to call one with no name on record. */
export const nameOf = (name: string | null): string => name ?? 'Unnamed member';

/**
 * A short form of an application's id, for reviewers: review is blind, so an
 * application is known by its id and its round and never by who applied.
 */
export const shortId = (id: string): string => id.replaceAll('-', '').slice(0, 8).toUpperCase();

export const applicationName = (id: string): string => `Application ${shortId(id)}`;

/** How an assignment looks to staff. */
export const assignmentTones: Readonly<Record<AssignmentStatus, TagTone>> = {
  assigned: 'info',
  submitted: 'success',
  conflicted: 'warning',
};

export const assignmentWords = (status: AssignmentStatus): string => assignmentStatuses[status];

/** Where a reviewer's own review stands. */
export type ReviewState = 'not started' | 'in progress' | 'submitted';

export function reviewStateOf({
  status,
  progress,
}: Pick<ReviewSummary, 'status' | 'progress'>): ReviewState {
  if (status === 'submitted') return 'submitted';
  return progress.scored === 0 ? 'not started' : 'in progress';
}

export const reviewStateWords: Readonly<Record<ReviewState, string>> = {
  'not started': 'Not started',
  'in progress': 'In progress',
  submitted: 'Submitted',
};

export const reviewStateTones: Readonly<Record<ReviewState, TagTone>> = {
  'not started': 'neutral',
  'in progress': 'info',
  submitted: 'success',
};

/** What a reviewer does next with a review. */
export const reviewActions: Readonly<Record<ReviewState, string>> = {
  'not started': 'Start review',
  'in progress': 'Continue',
  submitted: 'View review',
};

const dayFormat = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/** "21 January 2027", in the browser's time zone. */
export const formatDay = (iso: string): string => dayFormat.format(new Date(iso));

const dateFormat = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A date with no time, `2027-02-26`, as "26 February 2027" wherever the browser is. */
export const formatDate = (date: string): string => dateFormat.format(new Date(`${date}T00:00Z`));

/** The same date where there is little room, such as a table on a phone: "26 Feb 2027". */
export const shortDate = (date: string): string =>
  formatCalendarDay(date, { day: 'numeric', month: 'short', year: 'numeric' });

/** Today on the browser's calendar, `2027-02-26`. */
export function today(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Whether a review not yet submitted is past the date its stage's reviews were due. */
export const isOverdue = (
  review: { readonly status: string; readonly stage: { readonly reviewsDueOn: string | null } },
  on: string = today(),
): boolean =>
  review.status !== 'submitted' &&
  review.stage.reviewsDueOn !== null &&
  review.stage.reviewsDueOn < on;

const scoreFormat = numberFormatOf({
  minimumFractionDigits: 1,
  maximumFractionDigits: 2,
});

/** A score or a weighted total: "4.0", "3.67". */
export const formatScore = (value: number): string => scoreFormat.format(value);

const mapFormat = numberFormatOf({ minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A score among many that are read against each other, all to two places: "4.00", "3.67". */
export const formatInLine = (value: number): string => mapFormat.format(value);

/** A range of this much or more between reviewers is worth talking through before deciding. */
export const WIDE_SPREAD = 1.5;

/** Why an application's scores are not shown to the reader, for the place they would be. */
export const withheldWords = (because: Withheld): string =>
  because === 'conflict'
    ? 'Hidden, as you declared a conflict'
    : 'Hidden until you submit your review';

/** Whether reviewers are far enough apart to flag. One review has no spread to speak of. */
export const isWide = (row: { submitted: number; range: number | null }): boolean =>
  row.submitted >= 2 && row.range !== null && row.range >= WIDE_SPREAD;

type Ordered = Pick<ReviewSummary, 'status' | 'submittedAt'> & {
  stage: Pick<ReviewSummary['stage'], 'reviewsDueOn'>;
};

/**
 * A reviewer's list with the work first: reviews still to do by the day they
 * are due (those with no day after), then submitted ones, latest first. Ties
 * keep the order they came in.
 */
export function inWorkOrder<T extends Ordered>(reviews: readonly T[]): T[] {
  const due = (review: T) => review.stage.reviewsDueOn ?? '9999-12-31';
  return [...reviews].sort((a, b) => {
    const aDone = a.status === 'submitted';
    const bDone = b.status === 'submitted';
    if (aDone !== bDone) return aDone ? 1 : -1;
    if (!aDone) return due(a).localeCompare(due(b));
    return (b.submittedAt ?? '').localeCompare(a.submittedAt ?? '');
  });
}
