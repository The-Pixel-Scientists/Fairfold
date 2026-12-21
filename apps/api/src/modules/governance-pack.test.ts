// SPDX-License-Identifier: AGPL-3.0-or-later

import type { GrantMakingYear } from '@pixel-scientists/grants/server';
import { describe, expect, it } from 'vitest';

import { grantMakingSection } from './governance-pack.ts';

const line = (name: string, values: Partial<GrantMakingYear['programmes'][number]> = {}) => ({
  id: name,
  name,
  awarded: 0,
  awardedMinor: 0,
  paidMinor: 0,
  dueThisYearMinor: 0,
  afterYearMinor: 0,
  contingentMinor: 0,
  ...values,
});

const year = (
  programmes: GrantMakingYear['programmes'],
  missingRates: GrantMakingYear['missingRates'] = [],
): GrantMakingYear => ({
  currency: 'GBP',
  from: '2026-04-01',
  to: '2027-03-31',
  today: '2026-12-21',
  programmes,
  missingRates,
});

describe("the board pack's grant-making this financial year (#347)", () => {
  it('shows each programme and a total, and says how much of what is owed waits on a condition', () => {
    const section = grantMakingSection(
      year([
        line('Digital Inclusion Fund', {
          awarded: 2,
          awardedMinor: 4_350_000,
          paidMinor: 1_000_000,
          dueThisYearMinor: 2_000_000,
          afterYearMinor: 1_350_000,
          contingentMinor: 500_000,
        }),
        line('Neighbourhood Fund', { paidMinor: 250_000, dueThisYearMinor: 100_000 }),
      ]),
    );
    expect(section?.heading).toBe('Grant-making this financial year');
    expect(section?.blocks).toEqual([
      {
        type: 'paragraph',
        text: 'The financial year from 1 April 2026 to 31 March 2027, as it stood on 21 December 2026. Amounts are in GBP.',
      },
      {
        type: 'paragraph',
        text: 'Of the £34,500 still to pay, £5,000 waits on a condition the grantee has still to meet.',
      },
      {
        type: 'table',
        header: [
          'Programme',
          'Grants made',
          'Awarded',
          'Paid',
          'To pay by year end',
          'To pay after year end',
        ],
        rows: [
          ['Digital Inclusion Fund', '2', '£43,500', '£10,000', '£20,000', '£13,500'],
          ['Neighbourhood Fund', '0', '£0', '£2,500', '£1,000', '£0'],
          ['Total', '2', '£43,500', '£12,500', '£21,000', '£13,500'],
        ],
      },
    ]);
  });

  it('says when nothing owed waits on a condition, and names currencies left out', () => {
    const section = grantMakingSection(
      year([line('Coast Code Prize', { dueThisYearMinor: 250_000 })], ['EUR']),
    );
    expect(section?.blocks.slice(1, 3)).toEqual([
      {
        type: 'paragraph',
        text: 'All £2,500 still to pay is committed: none of it waits on a condition.',
      },
      {
        type: 'paragraph',
        text: 'Grants in EUR are left out: no exchange rate is recorded for them yet.',
      },
    ]);
  });

  it('leaves the section out when grants is off or nothing moved this year', () => {
    expect(grantMakingSection(null)).toBeNull();
    expect(grantMakingSection(year([]))).toBeNull();
  });
});
