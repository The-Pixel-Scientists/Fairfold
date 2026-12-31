// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { GrantRegister } from '../../contracts/index.ts';
import { registerCsv } from './registerCsv.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const register: GrantRegister = {
  currency: 'GBP',
  totals: {
    grants: 1,
    live: 1,
    awardedMinor: 1_000_050,
    unreleasedMinor: 0,
    paidMinor: 0,
    repaidMinor: 0,
    remainingMinor: 1_000_050,
    releasedMinor: 0,
    dueSoonMinor: 0,
    reportsLate: 0,
  },
  grants: [
    {
      id: id(1),
      organisation: { id: id(2), name: '=Riverside, Trust' },
      programme: { id: id(3), title: 'Community Fund' },
      round: { id: id(4), title: 'Autumn 2026' },
      status: 'live',
      currency: 'GBP',
      awardMinor: 1_000_050,
      paidMinor: 0,
      repaidMinor: 0,
      remainingMinor: 1_000_050,
      nextPayment: { dueOn: '2027-04-01', amountMinor: 500_000 },
      nextReport: null,
      reportsLate: 0,
      officer: null,
      decidedAt: '2026-11-20T10:00:00.000Z',
      terms: {
        startsOn: '2027-01-01',
        endsOn: '2028-06-30',
        firstEndsOn: '2027-12-31',
        firstAwardMinor: 900_000,
      },
      rating: { rating: 'amber', reasons: ['1 report is 3 days late'], byHand: false },
      custom: { region: 'north', themes: ['arts', 'health'], match: true },
    },
  ],
  page: 1,
  pages: 1,
  programmes: [],
  missingRates: [],
  fields: [
    {
      key: 'region',
      label: 'Region',
      help: '',
      type: 'choice',
      records: ['grant'],
      classification: 'internal',
      options: [
        { key: 'north', label: 'North' },
        { key: 'south', label: 'South' },
      ],
    },
    {
      key: 'themes',
      label: 'Themes',
      help: '',
      type: 'multi_choice',
      records: ['grant'],
      classification: 'public',
      options: [
        { key: 'arts', label: 'Arts' },
        { key: 'health', label: 'Health' },
      ],
    },
    {
      key: 'match',
      label: 'Match funded',
      help: '',
      type: 'yes_no',
      records: ['grant'],
      classification: 'internal',
      options: [],
    },
  ],
  figures: [],
};

describe('the grants register as CSV', () => {
  it('has a row per grant, amounts in the grant currency and ISO days, and the own fields last in words', () => {
    const [headings, row] = registerCsv(register, 'Europe/London')
      .replace(/^\uFEFF/, '')
      .split('\r\n');
    expect(headings).toBe(
      'Grant id,Organisation,Programme,Round,Status,Currency,First awarded,Awarded,Paid,Paid back,Still to pay,Starts,Ends,First agreed end,Next payment due,Next payment,Next report due,Reports late,Rating,Rating set by hand,Reasons for the rating,Grant officer,Decided on,Region,Themes,Match funded',
    );
    expect(row).toBe(
      `${id(1)},"'=Riverside, Trust",Community Fund,Autumn 2026,Live,GBP,9000.00,10000.50,0.00,0.00,10000.50,2027-01-01,2028-06-30,2027-12-31,2027-04-01,5000.00,,0,Amber,,1 report is 3 days late,,2026-11-20,North,"Arts, Health",Yes`,
    );
  });

  it('says which ratings staff set by hand, as the register does, and keeps their words safe', () => {
    const [grant] = register.grants;
    if (grant === undefined) throw new Error('The register has a grant.');
    const [headings = '', row = ''] = registerCsv(
      {
        ...register,
        fields: [],
        grants: [
          {
            ...grant,
            custom: {},
            rating: { rating: 'amber', reasons: ['=We ring them every Friday'], byHand: true },
          },
        ],
      },
      'Europe/London',
    )
      .replace(/^\uFEFF/, '')
      .split('\r\n');
    expect(headings).toContain(',Rating,Rating set by hand,Reasons for the rating,');
    expect(row).toContain(",Amber,Yes,'=We ring them every Friday,");
  });

  it('writes an own field that holds money as an amount a spreadsheet adds up', () => {
    const [grant] = register.grants;
    if (grant === undefined) throw new Error('The register has a grant.');
    const match = {
      key: 'match_funding',
      label: 'Match funding',
      help: '',
      type: 'money' as const,
      records: ['grant' as const],
      classification: 'internal' as const,
      options: [],
    };
    const lines = registerCsv(
      {
        ...register,
        fields: [match],
        grants: [
          { ...grant, custom: { match_funding: 650_000 } },
          { ...grant, custom: { match_funding: -1_250 } },
          { ...grant, custom: {} },
        ],
      },
      'Europe/London',
    ).split('\r\n');
    expect(lines[0]?.endsWith(',Decided on,Match funding (GBP)')).toBe(true);
    expect(lines.slice(1, 4).map((line) => line.split(',').at(-1))).toEqual([
      '6500.00',
      '-12.50',
      '',
    ]);
  });

  it('writes the day a grant was decided where the funder is, as the register shows it', () => {
    const [grant] = register.grants;
    if (grant === undefined) throw new Error('The register has a grant.');
    // Half past midnight on 2 June in a British summer is still 1 June in UTC.
    const late = { ...register, grants: [{ ...grant, decidedAt: '2026-06-01T23:30:00.000Z' }] };
    const decided = (timeZone: string) =>
      /,(\d{4}-\d{2}-\d{2}),North,/.exec(registerCsv(late, timeZone))?.[1];
    expect(decided('Europe/London')).toBe('2026-06-02');
    expect(decided('America/New_York')).toBe('2026-06-01');
  });

  it('puts figures from the warehouse after the own fields, money in the base currency', () => {
    const figure = (key: string, label: string, type: 'select' | 'money') => ({
      key,
      label,
      help: '',
      type,
      records: ['organisation' as const],
      classification: 'internal' as const,
      options: type === 'select' ? [{ key: 'c_high', label: 'High' }] : [],
    });
    const [headings, row] = registerCsv(
      {
        ...register,
        fields: [],
        figures: [
          figure('wh_risk', 'Risk band', 'select'),
          figure('wh_forecast', 'Forecast', 'money'),
        ],
        grants: register.grants.map((grant) => ({
          ...grant,
          custom: { wh_risk: 'c_high', wh_forecast: 120_050 },
        })),
      },
      'Europe/London',
    ).split('\r\n');
    expect(headings).toMatch(/,Risk band,Forecast \(GBP\)$/);
    expect(row).toMatch(/,High,1200\.50$/);
  });
});
