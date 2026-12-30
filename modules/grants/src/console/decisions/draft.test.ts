// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { checkDraft as check, draftOf, rangeHint, reasonsOffered, type Draft } from './draft.ts';

const gbp = (pounds: number) => ({ amountMinor: pounds * 100, currency: 'GBP' as const });
const range = { awardMinimum: gbp(5_000), awardMaximum: gbp(25_000) };

const nothingSaid = { reasons: [], feedback: '' };
const checkDraft = (draft: Pick<Draft, 'outcome' | 'amount'>, within: typeof range) =>
  check({ ...draft, ...nothingSaid }, within, null);

describe('draftOf', () => {
  it('starts empty, or from the decision recorded', () => {
    expect(draftOf(null)).toEqual({ outcome: '', amount: null, ...nothingSaid });
    expect(
      draftOf({
        outcome: 'accepted',
        amount: gbp(12_500),
        recordedAt: '2026-11-20T10:00:00.000Z',
        releasedAt: null,
      }),
    ).toEqual({ outcome: 'accepted', amount: gbp(12_500), ...nothingSaid });
  });
});

describe('checkDraft', () => {
  it('asks for an outcome', () => {
    expect(checkDraft({ outcome: '', amount: null }, range)).toEqual({
      problems: { outcome: 'Choose an outcome.' },
    });
  });

  it('sends a waitlisting or a decline with no amount, even if one was typed before', () => {
    for (const outcome of ['waitlisted', 'declined'] as const) {
      expect(checkDraft({ outcome, amount: gbp(9_000) }, range)).toEqual({ input: { outcome } });
    }
  });

  it('sends an award within the range, ends included', () => {
    for (const pounds of [5_000, 12_500, 25_000]) {
      expect(checkDraft({ outcome: 'accepted', amount: gbp(pounds) }, range)).toEqual({
        input: { outcome: 'accepted', amount: gbp(pounds) },
      });
    }
  });

  it('says what is wrong with an amount, in the words the server uses', () => {
    const problem = (amount: unknown) => {
      const checked = checkDraft({ outcome: 'accepted', amount }, range);
      return 'problems' in checked ? checked.problems.amount : undefined;
    };
    expect(problem(null)).toBe('Enter the amount to award, in pounds.');
    expect(problem('')).toBe('Enter the amount to award, in pounds.');
    expect(problem('lots')).toBe('Enter the amount in pounds, such as 12,500.');
    expect(problem(gbp(4_999))).toBe('Enter an amount between £5,000 and £25,000.');
    expect(problem(gbp(25_001))).toBe('Enter an amount between £5,000 and £25,000.');
    expect(problem({ amountMinor: 1_000_000, currency: 'EUR' })).toBe(
      'Enter the amount in pounds, such as 12,500.',
    );
  });
});

describe('reasons and feedback', () => {
  const recorded = {
    outcome: 'declined' as const,
    amount: null,
    recordedAt: '2026-11-20T10:00:00.000Z',
    releasedAt: null,
    reasons: ['need_unclear', 'other'],
    feedback: 'Tell us who will use the hall.',
  };

  it('sends only what differs from the decision recorded', () => {
    const draft = draftOf(recorded);
    expect(check(draft, range, recorded)).toEqual({ input: { outcome: 'declined' } });
    expect(check({ ...draft, reasons: ['other', 'need_unclear'] }, range, recorded)).toEqual({
      input: { outcome: 'declined' },
    });
    expect(check({ ...draft, reasons: [], feedback: '' }, range, recorded)).toEqual({
      input: { outcome: 'declined', reasons: [], feedback: '' },
    });
  });

  it('sends feedback with an award, and never its reasons', () => {
    const draft = { ...draftOf(recorded), outcome: 'accepted' as const, amount: gbp(5_000) };
    expect(check({ ...draft, feedback: 'A clear plan.' }, range, recorded)).toEqual({
      input: { outcome: 'accepted', amount: gbp(5_000), feedback: 'A clear plan.' },
    });
  });

  it('says when there are too many reasons or too much feedback', () => {
    const reasons = Array.from({ length: 11 }, (_, n) => `reason_${String(n)}`);
    const draft = { outcome: 'declined' as const, amount: null };
    expect(check({ ...draft, reasons, feedback: 'x'.repeat(3_001) }, range, null)).toEqual({
      problems: {
        reasons: 'Choose up to 10 reasons.',
        feedback: 'Keep the feedback to 3,000 characters or fewer.',
      },
    });
  });

  it('offers the reasons in use, and one switched off since that the decision gives', () => {
    const reason = (key: string, used: boolean) => ({ key, label: key, about: '', used });
    const all = [reason('kept', true), reason('off', false), reason('gone', false)];
    expect(reasonsOffered(all, ['off']).map(({ key }) => key)).toEqual(['kept', 'off']);
  });
});

describe('rangeHint', () => {
  it('shows the range in pounds', () => {
    expect(rangeHint(range)).toBe('Between £5,000 and £25,000, in pounds.');
  });
});
