// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether an award's conditions are the ones its agreement was accepted with,
// for what each version of migration 0540 and then 0567 kept (#902, #903).

import { expect, it } from 'vitest';

import { conditionsSigned } from './signatures.ts';

const row = (change: object = {}) => ({
  id: 'c1',
  title: 'Policy seen',
  payment_id: 'p2',
  report_id: null,
  state: 'open' as const,
  decided_at: null,
  payment: { number: 2, dueOn: '2027-11-01', amountMinor: 1_000 },
  report: null,
  reportDueOn: null,
  ...change,
});
const signed = {
  title: 'Policy seen',
  payment: { number: 2, dueOn: '2027-11-01', amountMinor: 1_000 },
  report: null,
};
const renumbered = row({ payment: { number: 1, dueOn: '2027-12-01', amountMinor: 1_500 } });
const told = [{ ...signed, reportDueOn: null }];

it('goes by the payment itself, wherever a variation has moved it', () => {
  const agreed = {
    conditions: [signed],
    held: [{ title: 'Policy seen', paymentId: 'p2', reportId: null }],
  };
  expect(conditionsSigned(agreed, [renumbered])).toBeNull();
  // Another payment that now has the old number is a change.
  expect(conditionsSigned(agreed, [row({ payment_id: 'p3' })])).toEqual(told);
  expect(conditionsSigned(agreed, [])).toEqual(told);
});

it("goes by the payment's number where its id was not kept", () => {
  expect(conditionsSigned({ conditions: [signed] }, [row()])).toBeNull();
  expect(conditionsSigned({ conditions: [signed] }, [renumbered])).toEqual(told);
});

it('says nothing where only the titles were kept, or nothing was', () => {
  const titles = { conditions: ['Policy seen'] } as unknown as Parameters<
    typeof conditionsSigned
  >[0];
  expect(conditionsSigned(titles, [row()])).toBeNull();
  expect(conditionsSigned(null, [row()])).toBeNull();
  expect(conditionsSigned({ conditions: null, held: [] }, [])).toBeNull();
});
