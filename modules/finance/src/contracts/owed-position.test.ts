// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  agesOf,
  coverDates,
  dueSoonMinor,
  evenDates,
  owedPosition,
  readyToChase,
  type OwedFacts,
} from './owed-position.ts';
import {
  fillTemplate,
  owedInputSchema,
  owedPlaceholders,
  owedSettingsInputSchema,
  shippedOwedSettings,
  shippedOwedTemplates,
} from './owed.ts';

const TODAY = '2027-06-15';

const facts = (change: Partial<OwedFacts> = {}): OwedFacts => ({
  amountMinor: 30_000,
  status: 'open',
  dues: [
    { dueOn: '2027-07-01', amountMinor: 10_000 },
    { dueOn: '2027-05-01', amountMinor: 10_000 },
    { dueOn: '2027-06-01', amountMinor: 10_000 },
  ],
  receivedMinor: 0,
  ...change,
});

describe('where money owed stands', () => {
  it('covers the oldest date first, whatever order the dates come in', () => {
    expect(coverDates(facts().dues, 14_000)).toEqual([
      { dueOn: '2027-05-01', amountMinor: 10_000, coveredMinor: 10_000 },
      { dueOn: '2027-06-01', amountMinor: 10_000, coveredMinor: 4_000 },
      { dueOn: '2027-07-01', amountMinor: 10_000, coveredMinor: 0 },
    ]);
  });

  it('is late from the oldest date not covered, and says what is due next', () => {
    expect(owedPosition(facts({ receivedMinor: 14_000 }), TODAY)).toEqual({
      state: 'late',
      receivedMinor: 14_000,
      leftMinor: 16_000,
      lateMinor: 6_000,
      lateSince: '2027-06-01',
      nextDueOn: '2027-07-01',
      nextDueMinor: 10_000,
    });
  });

  it('is not late on the day it is due', () => {
    const due = facts({ dues: [{ dueOn: TODAY, amountMinor: 30_000 }] });
    expect(owedPosition(due, TODAY).state).toBe('due_soon');
    expect(owedPosition(due, '2027-06-16').state).toBe('late');
  });

  it('is due soon within 30 days, and open before that', () => {
    const due = facts({ dues: [{ dueOn: '2027-07-15', amountMinor: 30_000 }] });
    expect(owedPosition(due, TODAY).state).toBe('due_soon');
    expect(owedPosition(due, '2027-06-14').state).toBe('open');
  });

  it('counts what is due soon whatever else is late', () => {
    // £100 on 1 July is within 30 days; the two dates before it are late.
    expect(dueSoonMinor(facts(), TODAY)).toBe(10_000);
    expect(dueSoonMinor(facts({ receivedMinor: 24_000 }), TODAY)).toBe(6_000);
    expect(dueSoonMinor(facts({ status: 'cancelled' }), TODAY)).toBe(0);
  });

  it('is settled once all of it came in, and owes nothing once closed', () => {
    expect(owedPosition(facts({ receivedMinor: 30_000 }), TODAY)).toMatchObject({
      state: 'settled',
      leftMinor: 0,
      nextDueOn: null,
    });
    expect(owedPosition(facts({ status: 'written_off', receivedMinor: 5_000 }), TODAY)).toEqual({
      state: 'written_off',
      receivedMinor: 5_000,
      leftMinor: 0,
      lateMinor: 0,
      lateSince: null,
      nextDueOn: null,
      nextDueMinor: 0,
    });
  });

  it('sorts what is left by how long it has been late', () => {
    expect(agesOf(facts({ receivedMinor: 14_000 }), '2027-07-02')).toEqual(
      [
        { age: 'to_60', leftMinor: 6_000 },
        { age: 'to_30', leftMinor: 10_000 },
      ].toSorted((a, b) => (a.age === 'to_60' ? -1 : b.age === 'to_60' ? 1 : 0)),
    );
    expect(agesOf(facts({ status: 'cancelled' }), TODAY)).toEqual([]);
  });

  it('is ready to chase when late and not chased in the days the organisation chose', () => {
    const late = { state: 'late' } as const;
    expect(readyToChase(late, null, 14, TODAY)).toBe(true);
    expect(readyToChase(late, '2027-06-02', 14, TODAY)).toBe(false);
    expect(readyToChase(late, '2027-06-01', 14, TODAY)).toBe(true);
    expect(readyToChase({ state: 'due_soon' }, null, 14, TODAY)).toBe(false);
  });
});

describe('even dates', () => {
  it('add up to the penny, and keep the day where the month has one', () => {
    const dates = evenDates(10_000, 3, '2027-01-31');
    expect(dates).toEqual([
      { dueOn: '2027-01-31', amountMinor: 3_334 },
      { dueOn: '2027-02-28', amountMinor: 3_333 },
      { dueOn: '2027-03-31', amountMinor: 3_333 },
    ]);
    expect(evenDates(100, 2, '2027-12-15').map((due) => due.dueOn)).toEqual([
      '2027-12-15',
      '2028-01-15',
    ]);
    expect(evenDates(100, 3, '2027-11-30', 3).map((due) => due.dueOn)).toEqual([
      '2027-11-30',
      '2028-02-29',
      '2028-05-30',
    ]);
  });
});

describe('what a member enters', () => {
  const input = {
    payerPartyId: '4f1c7e9a-0b7e-4c1e-9d57-1b0d6f3f7a11',
    kindKey: 'unspent',
    reference: null,
    agreedOn: '2027-04-01',
    reason: 'Less was spent than planned.',
    amountMinor: 30_000,
    currency: 'GBP',
    grantId: null,
    dates: facts().dues,
  };

  it('has dates that add up to the amount, each once', () => {
    expect(owedInputSchema.safeParse(input).success).toBe(true);
    const short = owedInputSchema.safeParse({ ...input, amountMinor: 30_001 });
    expect(short.error?.issues.map((issue) => issue.path)).toEqual([['dates']]);
    const twice = [facts().dues[0], facts().dues[0], facts().dues[1]];
    expect(owedInputSchema.safeParse({ ...input, dates: twice }).success).toBe(false);
  });

  it('keeps the shipped kinds and reminders valid as an organisation would save them', () => {
    expect(owedSettingsInputSchema.safeParse(shippedOwedSettings).success).toBe(true);
    const archived = shippedOwedSettings.kinds.map((kind) => ({ ...kind, archived: true }));
    expect(
      owedSettingsInputSchema.safeParse({ ...shippedOwedSettings, kinds: archived }).success,
    ).toBe(false);
  });
});

describe('reminder wording', () => {
  it('names only the placeholders it can fill in', () => {
    const values = Object.fromEntries(
      Object.keys(owedPlaceholders).map((name) => [name, `<${name}>`]),
    ) as Record<keyof typeof owedPlaceholders, string>;
    for (const { subject, body } of shippedOwedTemplates) {
      expect(fillTemplate(`${subject}\n${body}`, values)).not.toContain('{{');
    }
    expect(fillTemplate('{{ payer }} {{nobody}}', values)).toBe('<payer> {{nobody}}');
  });
});
