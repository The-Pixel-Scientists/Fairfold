// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  claimSmallDonationsSchema,
  fundraisingMessages,
  fundraisingSettingsInputSchema,
  isReceipt,
  openTaxYears,
  shareSmall,
  shippedFundraisingSettings,
  shippedReceipt,
  smallClaimBy,
  smallLimit,
  taxYearDays,
  taxYearOf,
} from './index.ts';

const { receipts, smallDonations, ...older } = shippedFundraisingSettings;

describe('small donations', () => {
  it('belong to the tax year, which starts on 6 April', () => {
    expect(taxYearOf('2026-04-05')).toBe(2025);
    expect(taxYearOf('2026-04-06')).toBe(2026);
    expect(taxYearOf('2027-01-01')).toBe(2026);
    expect(taxYearDays(2026)).toEqual({ startsOn: '2026-04-06', endsOn: '2027-04-05' });
  });

  it('can be claimed until two years after the end of the tax year', () => {
    expect(smallClaimBy(2024)).toBe('2027-04-05');
    expect(openTaxYears('2026-12-29')).toEqual([2026, 2025, 2024]);
    expect(openTaxYears('2027-04-05')).toEqual([2026, 2025, 2024]);
    expect(openTaxYears('2027-04-06')).toEqual([2027, 2026, 2025]);
  });

  it('come to £8,000 at most, and to no more than ten times the gifts Gift Aid is claimed on', () => {
    expect(smallLimit(0)).toBe(0);
    expect(smallLimit(79_999)).toBe(799_990);
    expect(smallLimit(80_000)).toBe(800_000);
    expect(smallLimit(5_000_000)).toBe(800_000);
  });

  it('are taken earliest first, and the last in part where the limit falls inside it', () => {
    const gifts = [{ leftMinor: 1_000 }, { leftMinor: 40_000 }, { leftMinor: 500 }];
    expect(shareSmall(gifts, 26_000)).toEqual([
      { leftMinor: 1_000, amountMinor: 1_000 },
      { leftMinor: 40_000, amountMinor: 25_000 },
    ]);
    expect(shareSmall(gifts, 100_000).map(({ amountMinor }) => amountMinor)).toEqual([
      1_000, 40_000, 500,
    ]);
    expect(shareSmall(gifts, -300)).toEqual([]);
  });

  it('go on a claim a tax year at a time, each once', () => {
    expect(claimSmallDonationsSchema.safeParse({ taxYears: [] }).success).toBe(true);
    expect(claimSmallDonationsSchema.safeParse({ taxYears: [2025, 2025] }).success).toBe(false);
  });

  it('count a collection only among the ways of giving that count', () => {
    const check = (methods: string[], collections: string[]) =>
      fundraisingSettingsInputSchema.safeParse({
        ...older,
        smallDonations: { on: true, methods, collections },
      });
    expect(check(['cash', 'tin'], ['tin']).success).toBe(true);
    const wrong = check(['cash'], ['tin']);
    expect(wrong.error?.issues.map(({ path }) => path.join('.'))).toEqual([
      'smallDonations.collections',
    ]);
    expect(check(['cash', 'cash'], []).success).toBe(false);
  });
});

describe('a receipt', () => {
  it('names the gift and the organisation', () => {
    expect(isReceipt(shippedReceipt)).toBe(true);
    expect(isReceipt({ body: 'Thank you for {{ gifts }} to {{organisation}}.' })).toBe(true);
    expect(isReceipt({ body: 'Thank you for {{gifts}}.' })).toBe(false);
  });

  it('and small donations are off until somebody switches them on', () => {
    expect(receipts).toEqual({ templateKey: null, thanks: false });
    expect(smallDonations.on).toBe(false);
  });

  it('is left as it was by a change that does not mention it', () => {
    expect(fundraisingSettingsInputSchema.safeParse(older).success).toBe(true);
    const wrong = fundraisingSettingsInputSchema.safeParse({
      ...older,
      receipts: { templateKey: 'No key', thanks: false },
    });
    expect(wrong.error?.issues[0]?.message).toBe(fundraisingMessages.receiptLetter);
  });
});
