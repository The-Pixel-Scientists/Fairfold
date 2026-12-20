// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { FlowOptions } from '../../contracts/index.ts';
import { conditionWords, NO_BUDGET_LINES, readables } from './model.ts';

const options = (over: Partial<FlowOptions> = {}): FlowOptions => ({
  questions: [
    { id: 'f_amount', label: 'How much are you asking for?', type: 'currency', options: [] },
  ],
  fields: [{ record: 'grant', key: 'match', label: 'Match funding', type: 'money', options: [] }],
  members: [],
  teams: [],
  labels: [],
  currency: 'GBP',
  baseCurrency: 'GBP',
  budgetLines: true,
  ...over,
});

describe('the amount asked for (#237)', () => {
  it('is offered where the round asks for budget lines', () => {
    const [amount] = readables(options());
    expect(amount).toMatchObject({ source: 'amount', kind: 'money' });
    expect(amount?.unavailable).toBeUndefined();
  });

  it('says why it never matches where the round asks for none', () => {
    const [amount] = readables(options({ budgetLines: false }));
    expect(amount?.unavailable).toBe(NO_BUDGET_LINES);
  });
});

describe('amounts in conditions (#238)', () => {
  it('are in the round’s currency, and the funder’s own fields in its base currency', () => {
    const all = readables(options({ currency: 'EUR', baseCurrency: 'GBP' }));
    expect(
      conditionWords(
        { source: 'answer', ref: 'f_amount', test: 'at_least', value: 1_000_000 },
        all,
      ),
    ).toBe('How much are you asking for? is at least €10,000');
    expect(
      conditionWords({ source: 'grant_field', ref: 'match', test: 'at_most', value: 50_000 }, all),
    ).toBe('Match funding is at most £500');
  });
});
