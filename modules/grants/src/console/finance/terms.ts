// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a grant's page says about its dates and values as first agreed, as
// agreed now and as they happened (ADR 0098), worked out in one place the
// tests can reach.

import { call } from '@pixel-scientists/domain/api';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import {
  getTerms,
  moveReportDueDate,
  originalReasons,
  requestNewDates,
  setGrantDates,
} from '../../contracts/index.ts';
import type {
  GrantDatesInput,
  NewDatesInput,
  ReportDueDateInput,
  Terms,
  Variation,
} from '../../contracts/index.ts';
import { formatDate, shortDate } from '../assessment/words.ts';

export const loadTerms = (submissionId: string) => call(getTerms, { params: { submissionId } });

export const saveGrantDates = (submissionId: string, body: GrantDatesInput, options: OpenedAt) =>
  call(setGrantDates, { params: { submissionId }, body }, options);

export const askForDates = (submissionId: string, body: NewDatesInput) =>
  call(requestNewDates, { params: { submissionId }, body });

export const moveDueDate = (
  submissionId: string,
  reportId: string,
  body: ReportDueDateInput,
  options: OpenedAt,
) => call(moveReportDueDate, { params: { submissionId, reportId }, body }, options);

export const NOT_RECORDED = 'Not recorded';

/**
 * The first value to show for something agreed: until the first terms are
 * kept they follow what is agreed now, and afterwards one nobody recorded is
 * said to be so, never guessed.
 */
export function firstOf<T>(terms: Terms, original: T | null, agreed: T | null): T | null {
  return terms.fixed === null ? agreed : original;
}

/**
 * When the first terms were kept and why, or when they will be. `dayOf`
 * gives the day a moment fell on where the organisation is.
 */
export function originalNote(
  terms: Terms,
  dayOf: (moment: string) => string = (moment) => moment.slice(0, 10),
): string {
  if (terms.fixed === null) {
    return 'Nothing is final yet, so the original follows what is agreed now. It is kept for good once the grantee accepts the agreement or, with no agreement, once the first payment is sent to Payments or recorded as paid.';
  }
  if (terms.fixed.because === 'earlier') {
    return 'This award was made before Fairfold kept what was first agreed, so some of it is not recorded.';
  }
  const { startsOn, endsOn } = terms.dates;
  const undated = startsOn.original === null && endsOn.original === null;
  return (
    `The original was kept on ${formatDate(dayOf(terms.fixed.at))}, when ${originalReasons[terms.fixed.because]}.` +
    (undated ? ' Nobody had recorded when the grant would start and end.' : '')
  );
}

type NewDates = NonNullable<Variation['dates']>;

/** What new dates change: "Ends 1 Mar 2028, was 1 Sep 2027". */
export function newDatesWords(dates: NewDates): string {
  const moved = (word: string, before: string | null, after: string | null) =>
    after === null || after === before
      ? []
      : [`${word} ${shortDate(after)}${before === null ? '' : `, was ${shortDate(before)}`}`];
  return [
    ...moved('starts', dates.startsBefore, dates.startsAfter),
    ...moved('ends', dates.endsBefore, dates.endsAfter),
  ].join('; ');
}
