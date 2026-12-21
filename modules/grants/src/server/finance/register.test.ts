// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { financialYearOf } from './register.ts';

describe("the funder's financial year (#347)", () => {
  it('runs from the first day of its first month to the last day before it comes round again', () => {
    expect(financialYearOf('2026-12-21', 4)).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(financialYearOf('2027-03-31', 4)).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(financialYearOf('2027-04-01', 4)).toEqual({ from: '2027-04-01', to: '2028-03-31' });
    expect(financialYearOf('2027-06-01', 1)).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    expect(financialYearOf('2028-01-15', 3)).toEqual({ from: '2027-03-01', to: '2028-02-29' });
    expect(financialYearOf('2026-12-01', 12)).toEqual({ from: '2026-12-01', to: '2027-11-30' });
  });
});
