// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  fundraisingSettingsInputSchema,
  shippedFundraisingSettings,
} from '@pixel-scientists/fundraising/contracts';
import { describe, expect, it } from 'vitest';

import {
  demoAsks,
  demoCampaigns,
  demoFundraisingWords,
  demoGiftAid,
  demoLegacies,
  demoLetters,
  demoPledges,
  demoReceipts,
  demoReminders,
  demoSmallDonations,
  fundDonors,
  givers,
  SUPPORTER_PURPOSE,
} from '../../../../packages/db/seed/scenarios/demo/fundraising-data.ts';
import type { DemoCampaign } from '../../../../packages/db/seed/scenarios/demo/fundraising-data.ts';

const keys = (list: keyof typeof demoFundraisingWords) =>
  new Set<string>(demoFundraisingWords[list].map(({ key }) => key));

const outcomeOf = (list: 'askStages' | 'legacyStages', key: string) =>
  demoFundraisingWords[list].find((stage) => stage.key === key)?.outcome;

const campaigns = Object.values<DemoCampaign>(demoCampaigns);

describe("the demo's fundraising", () => {
  // The seed cannot import a module, so it writes these out itself.
  it('has words, letters and days the settings accept', () => {
    const settings = {
      words: demoFundraisingWords,
      letters: demoLetters,
      giftAid: demoGiftAid,
      contactPurposes: [SUPPORTER_PURPOSE.key],
      ...demoReminders,
      receipts: demoReceipts,
      smallDonations: demoSmallDonations,
    };
    expect(fundraisingSettingsInputSchema.parse(settings)).toEqual(settings);
  });

  it('asks for Gift Aid in the words Fundraising ships', () => {
    const { wordingOne, wordingAll } = shippedFundraisingSettings.giftAid;
    expect(demoGiftAid).toMatchObject({ wordingOne, wordingAll });
  });

  it('runs campaigns of its own kinds, each appeal inside one that is there', () => {
    for (const { name, kind, inside, method, starts, ends, gifts } of campaigns) {
      expect(keys('campaignKinds'), name).toContain(kind);
      if (method !== undefined) expect(keys('methods'), name).toContain(method);
      if (inside !== undefined) expect(Object.keys(demoCampaigns)).toContain(inside);
      if (ends !== undefined) expect(ends, name).toBeGreaterThan(starts);
      // A gift that has not come in yet cannot be recorded.
      if (gifts !== undefined) expect(gifts[2], name).toBeLessThanOrEqual(0);
    }
  });

  it('asks people who are there, and has money only from those who said yes', () => {
    const known = [...Object.keys(givers), ...Object.keys(fundDonors)];
    for (const { name, from, kind, stage, opened, since, paid } of demoAsks) {
      expect(known, name).toContain(from);
      expect(keys('askKinds'), name).toContain(kind);
      expect(keys('askStages'), name).toContain(stage);
      expect(opened, name).toBeLessThanOrEqual(since);
      if (paid !== undefined) expect(outcomeOf('askStages', stage), name).toBe('won');
    }
  });

  it('has pledges paid in part, and never past what was promised', () => {
    const total = (amounts: readonly (readonly [number, number])[]) =>
      amounts.reduce((sum, [, pounds]) => sum + pounds, 0);
    for (const { from, dates, paid } of demoPledges) {
      expect(total(paid), String(from)).toBeLessThanOrEqual(total(dates));
      expect(new Set(dates.map(([days]) => days)).size).toBe(dates.length);
    }
  });

  it('closes a legacy only at a stage that ends it', () => {
    for (const { estate, stage, closed } of demoLegacies) {
      expect(keys('legacyStages'), estate).toContain(stage);
      expect(outcomeOf('legacyStages', stage) !== 'open', estate).toBe(closed !== undefined);
    }
  });
});
