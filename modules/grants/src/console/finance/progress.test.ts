// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { ReportedAnswer } from '../../contracts/index.ts';
import { answerOrder, answerText, lateReportWords, needsOf, tallyOf } from './progress.ts';

const none = {
  reports_late: 0,
  payments_late: 0,
  conditions_late: 0,
  risks_high: 0,
  past_end: 0,
  reports_to_read: 0,
};

const rows = (...answers: (ReportedAnswer | null)[]) =>
  answers.map((answer) => ({
    latestReport: { title: 'Year 1', sentAt: '2027-01-02T09:00:00.000Z', asked: true, answer },
  }));

const chosen = (...words: string[]): ReportedAnswer => ({ kind: 'chosen', words });

describe('how a grant is doing, in words', () => {
  it('says what needs attention, the most pressing first', () => {
    expect(needsOf(none)).toEqual([]);
    expect(
      needsOf({ ...none, reports_to_read: 1, reports_late: 2, past_end: 1 }).map(
        ({ text }) => text,
      ),
    ).toEqual(['2 reports late', 'Past its end date', 'Report to review']);
  });

  it('says which report is late, by how long, and where it stands', () => {
    const late = { title: 'Year 1', dueOn: '2027-01-24', sentBackAt: null, reminders: 0 };
    const today = '2027-02-01';
    expect(lateReportWords(late, today)).toBe('“Year 1”, 8 days late. No reminder sent.');
    expect(lateReportWords({ ...late, reminders: 2 }, today)).toBe(
      '“Year 1”, 8 days late. 2 reminders sent.',
    );
    expect(lateReportWords({ ...late, sentBackAt: '2027-01-28T10:00:00.000Z' }, today)).toBe(
      '“Year 1”, 8 days late. Sent back on 28 January 2027.',
    );
  });

  it('writes and sorts each kind of answer', () => {
    expect(answerText(null)).toBe('');
    expect(answerText(chosen('A', 'B'))).toBe('A, B');
    expect(answerText({ kind: 'yes_no', yes: false })).toBe('No');
    expect(answerText({ kind: 'number', number: 1200 })).toBe('1,200');
    expect(answerText({ kind: 'amount', amountMinor: 1050, currency: 'EUR' })).toBe('€10.50');
    expect(answerText({ kind: 'date', on: '2027-02-01' })).toBe('1 February 2027');
    expect(answerOrder({ kind: 'date', on: '2027-02-01' })).toBe('2027-02-01');
    expect(answerOrder({ kind: 'number', number: 9 })).toBe(9);
  });

  it('counts answers in words, once for each grant, and leaves numbers uncounted', () => {
    expect(tallyOf(rows(chosen('A', 'B'), chosen('B'), null))).toEqual([
      { answer: 'B', grants: 2 },
      { answer: 'A', grants: 1 },
    ]);
    expect(tallyOf(rows({ kind: 'yes_no', yes: true }))).toEqual([{ answer: 'Yes', grants: 1 }]);
    expect(tallyOf(rows({ kind: 'number', number: 4 }))).toBeNull();
    expect(tallyOf(rows(null))).toBeNull();
  });
});
