// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How every live grant is doing: what the page reads, and how it puts each
// check and each answer in words.

import { call } from '@pixel-scientists/domain/api';
import { formatNumber, LANGUAGE } from '@pixel-scientists/domain/platform';
import type { TagTone } from '@pixel-scientists/ui';

import { getGrantProgress, grantCheckKeys } from '../../contracts/index.ts';
import type {
  GrantCheck,
  GrantCheckCounts,
  GrantProgressRow,
  ReportedAnswer,
} from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { formatDay } from '../submissions/words.tsx';
import { daysWords } from './dashboards.ts';
import { pounds } from './drafts.ts';
import { daysBetween } from './grants.ts';

/** The page's figures with the question they answer, so a new question's column waits for its answers. */
export const loadProgress = async (question: string) => ({
  question,
  progress: await call(getGrantProgress, { query: question === '' ? {} : { question } }),
});

/** Late and high-risk things are red; what staff should look into is amber. The page's key says so. */
export const checkTones: Record<GrantCheck, TagTone> = {
  reports_late: 'danger',
  payments_late: 'danger',
  conditions_late: 'warning',
  risks_high: 'danger',
  past_end: 'warning',
  reports_to_read: 'warning',
};

const some = (count: number, one: string, other: string) =>
  count === 1 ? one : `${formatNumber(count)} ${other}`;

const words: Record<GrantCheck, (count: number) => string> = {
  reports_late: (count) => some(count, 'Report late', 'reports late'),
  payments_late: (count) => some(count, 'Payment late', 'payments late'),
  conditions_late: (count) =>
    some(count, 'Condition holding up a payment', 'conditions holding up a payment'),
  risks_high: (count) => some(count, 'High risk open', 'high risks open'),
  past_end: () => 'Past its end date',
  reports_to_read: (count) => some(count, 'Report to review', 'reports to review'),
};

/** What needs somebody on a grant, the most pressing first, such as "2 reports late". */
export const needsOf = (checks: GrantCheckCounts): { key: GrantCheck; text: string }[] =>
  grantCheckKeys.flatMap((key) =>
    checks[key] === 0 ? [] : [{ key, text: words[key](checks[key]) }],
  );

/** "“Year 1 report”, 8 days late. Sent back on 25 December 2026." */
export function lateReportWords(
  { title, dueOn, sentBackAt, reminders }: NonNullable<GrantProgressRow['lateReport']>,
  today: string,
): string {
  const late = `“${title}”, ${daysWords(daysBetween(dueOn, today))} late.`;
  if (sentBackAt !== null) return `${late} Sent back on ${formatDay(sentBackAt)}.`;
  if (reminders === 0) return `${late} No reminder sent.`;
  return `${late} ${some(reminders, '1 reminder', 'reminders')} sent.`;
}

/** An answer as the page and the file show it; empty where there is none. */
export function answerText(answer: ReportedAnswer | null): string {
  switch (answer?.kind) {
    case 'chosen':
      return answer.words.join(', ');
    case 'yes_no':
      return answer.yes ? 'Yes' : 'No';
    case 'number':
      return formatNumber(answer.number);
    case 'amount':
      return pounds(answer.amountMinor, answer.currency);
    case 'date':
      return formatDate(answer.on);
    default:
      return '';
  }
}

/** Sorts after every answer in words. */
const LAST = '\u{10ffff}';

/** What an answer sorts by: numbers, amounts and dates by size, the rest by their words, none last. */
export function answerOrder(answer: ReportedAnswer | null): string | number {
  switch (answer?.kind) {
    case 'number':
      return answer.number;
    case 'amount':
      return answer.amountMinor;
    case 'date':
      return answer.on;
    default:
      return answerText(answer) || LAST;
  }
}

/** The most different answers a tally shows: past this the table reads better. */
const MOST_ANSWERS = 12;

/**
 * How many grants gave each answer, the most given first, for answers in
 * words. Null when they are numbers, amounts or dates, when nobody answered,
 * or when there are too many different ones to compare.
 */
export function tallyOf(
  rows: readonly Pick<GrantProgressRow, 'latestReport'>[],
): { answer: string; grants: number }[] | null {
  const counts = new Map<string, number>();
  for (const { latestReport } of rows) {
    const answer = latestReport?.answer ?? null;
    if (answer === null) continue;
    if (answer.kind !== 'chosen' && answer.kind !== 'yes_no') return null;
    const given = answer.kind === 'chosen' ? answer.words : [answerText(answer)];
    for (const each of new Set(given)) counts.set(each, (counts.get(each) ?? 0) + 1);
  }
  if (counts.size === 0 || counts.size > MOST_ANSWERS) return null;
  return [...counts]
    .map(([answer, grants]) => ({ answer, grants }))
    .sort((a, b) => b.grants - a.grants || a.answer.localeCompare(b.answer, LANGUAGE));
}
