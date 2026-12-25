// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import { describe, expect, it } from 'vitest';

import { financeMessages } from '../../contracts/index.ts';
import {
  budgetBody,
  lineBoxFor,
  moneyOf,
  paymentBoxFor,
  paymentsBody,
  periodOf,
  pounds,
} from './drafts.ts';
import type { LineDraft, PaymentDraft } from './drafts.ts';

const line: LineDraft = {
  key: 'new-1',
  category: 'Staff',
  year: '2027',
  quarter: '2',
  plannedMinor: moneyOf(500_000, 'GBP'),
  contractedMinor: null,
  actualMinor: null,
};

const payment: PaymentDraft = {
  key: 'new-1',
  dueOn: '2027-04-15',
  amountMinor: moneyOf(100_000, 'GBP'),
  basis: 'liability',
  condition: 'Left over from a contingent payment',
  paidOn: null,
};

function problemsOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof ProblemError) return error.errors.map(({ field }) => field);
    throw error;
  }
  return [];
}

describe('the budget form', () => {
  it('sends pence, a quarter as a number and an empty box as nothing', () => {
    expect(budgetBody([line])).toEqual({
      lines: [
        {
          category: 'Staff',
          year: 2027,
          quarter: 2,
          plannedMinor: 500_000,
          contractedMinor: null,
          actualMinor: null,
        },
      ],
    });
  });

  it('names a year or amount that is not one, and a planned amount left empty, in form order', () => {
    expect(
      problemsOf(() =>
        budgetBody([{ ...line, year: '27', plannedMinor: null, actualMinor: 'lots' }]),
      ),
    ).toEqual(['body.lines.0.year', 'body.lines.0.plannedMinor', 'body.lines.0.actualMinor']);
  });

  it('names the box a path from the API belongs to', () => {
    expect(lineBoxFor('body.lines.2.quarter')).toBe('line-2-quarter');
    expect(lineBoxFor('body.lines.2')).toBe('line-2-category');
    expect(lineBoxFor('body.lines')).toBe('add-line');
  });
});

describe('the payments form', () => {
  it('drops the condition of a liability and asks for one on a contingent payment', () => {
    expect(paymentsBody([payment]).payments[0]?.condition).toBe('');
    expect(
      problemsOf(() => paymentsBody([{ ...payment, basis: 'contingent', condition: '' }])),
    ).toEqual(['body.payments.0.condition']);
  });

  it('asks for a due date and an amount', () => {
    expect(
      problemsOf(() => paymentsBody([{ ...payment, dueOn: null, amountMinor: null }])),
    ).toEqual(['body.payments.0.dueOn', 'body.payments.0.amountMinor']);
    expect(paymentBoxFor('body.payments.1.paidOn')).toBe('payment-1-paidOn');
  });
});

describe('the words', () => {
  it('write a period and an amount', () => {
    expect(periodOf({ year: 2027, quarter: 3 })).toBe('Q3 2027');
    expect(periodOf({ year: 2027, quarter: null })).toBe('2027');
    expect(pounds(250_050, 'GBP')).toBe('£2,500.50');
    expect(pounds(250_050, 'EUR')).toBe('€2,500.50');
    expect(pounds(null, 'GBP')).toBe('–');
    expect(financeMessages.amount).not.toContain('pounds');
  });
});
