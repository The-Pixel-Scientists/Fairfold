// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  convert,
  currencyName,
  formatMoney,
  majorUnits,
  MAX_MONEY_MINOR,
  minorFrom,
  moneySchema,
  plainMoney,
  rateSchema,
  splitMinor,
  totalsByCurrency,
} from './money.ts';

describe('moneySchema', () => {
  it('takes a whole number of minor units with a currency', () => {
    expect(moneySchema.parse({ amountMinor: 2_500_000, currency: 'GBP' })).toEqual({
      amountMinor: 2_500_000,
      currency: 'GBP',
    });
  });

  it('takes the currencies funders award in (#144)', () => {
    for (const currency of ['EUR', 'USD', 'KES', 'JPY']) {
      expect(moneySchema.safeParse({ amountMinor: 1000, currency }).success).toBe(true);
    }
  });

  it('refuses fractions, strings, unsafe integers, unknown currencies and extra keys', () => {
    for (const value of [
      { amountMinor: 10.5, currency: 'GBP' },
      { amountMinor: '1000', currency: 'GBP' },
      { amountMinor: 2 ** 53, currency: 'GBP' },
      { amountMinor: 1000, currency: 'XYZ' },
      { amountMinor: 1000, currency: 'gbp' },
      { amountMinor: 1000, currency: 'GBP', amount: 10 },
    ]) {
      expect(moneySchema.safeParse(value).success).toBe(false);
    }
  });
});

describe('formatMoney', () => {
  it('writes pounds as the content style guide does', () => {
    expect(formatMoney({ amountMinor: 2_500_000, currency: 'GBP' })).toBe('£25,000');
    expect(formatMoney({ amountMinor: 15_000_000, currency: 'GBP' })).toBe('£150,000');
    expect(formatMoney({ amountMinor: 0, currency: 'GBP' })).toBe('£0');
  });

  it('shows pence only when there are some', () => {
    expect(formatMoney({ amountMinor: 2_500_050, currency: 'GBP' })).toBe('£25,000.50');
    expect(formatMoney({ amountMinor: 1, currency: 'GBP' })).toBe('£0.01');
  });
});

describe('other currencies (#144)', () => {
  it('writes each in its own symbol and minor unit', () => {
    expect(formatMoney({ amountMinor: 2_500_000, currency: 'EUR' })).toBe('€25,000');
    expect(formatMoney({ amountMinor: 1_050, currency: 'USD' })).toBe('US$10.50');
    expect(formatMoney({ amountMinor: 250_000, currency: 'JPY' })).toBe('JP¥250,000');
    expect(majorUnits({ amountMinor: 250_000, currency: 'JPY' })).toBe(250_000);
    expect(majorUnits({ amountMinor: 2_500_050, currency: 'EUR' })).toBe(25_000.5);
    expect(currencyName('EUR')).toBe('EUR, Euro');
  });

  it('writes and reads an amount with the decimal places its currency has', () => {
    expect(plainMoney({ amountMinor: 125_005, currency: 'GBP' })).toBe('1250.05');
    expect(plainMoney({ amountMinor: -5, currency: 'EUR' })).toBe('-0.05');
    expect(plainMoney({ amountMinor: 125_000, currency: 'JPY' })).toBe('125000');
    expect(minorFrom('1250.5', 'GBP')).toBe(125_050);
    expect(minorFrom('1250', 'JPY')).toBe(1_250);
    expect(minorFrom('1250.5', 'JPY')).toBeNull();
    expect(minorFrom('1250.505', 'EUR')).toBeNull();
    expect(minorFrom('-5', 'EUR')).toBeNull();
    expect(minorFrom('ten', 'EUR')).toBeNull();
  });

  it('turns an amount into the base currency only by the rate given, exactly', () => {
    expect(convert({ amountMinor: 1_000_000, currency: 'EUR' }, '0.85', 'GBP')).toEqual({
      amountMinor: 850_000,
      currency: 'GBP',
    });
    // 333.33 USD at 0.78912345 is 263.0384396..., so 263.04.
    expect(convert({ amountMinor: 33_333, currency: 'USD' }, '0.78912345', 'GBP')).toEqual({
      amountMinor: 26_304,
      currency: 'GBP',
    });
    // Yen have no minor unit: 250,000 yen at 0.0052 is £1,300.
    expect(convert({ amountMinor: 250_000, currency: 'JPY' }, '0.0052', 'GBP')).toEqual({
      amountMinor: 130_000,
      currency: 'GBP',
    });
    // The largest award at a large rate stays exact.
    expect(
      convert({ amountMinor: 100_000_000_000, currency: 'GBP' }, '160.12345678', 'JPY'),
    ).toEqual({ amountMinor: 160_123_456_780, currency: 'JPY' });
    expect(convert({ amountMinor: 5, currency: 'GBP' }, '2', 'GBP')).toEqual({
      amountMinor: 5,
      currency: 'GBP',
    });
  });

  it('takes a rate as a positive decimal with at most eight places', () => {
    for (const good of ['1', '0.85', '1.17250000', '160.12345678']) {
      expect(rateSchema.safeParse(good).success, good).toBe(true);
    }
    for (const bad of ['0', '0.000', '-1', '1.123456789', '1e3', ' 1', '01.2', '']) {
      expect(rateSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('totals each currency apart', () => {
    expect(
      totalsByCurrency([
        { amountMinor: 100, currency: 'GBP' },
        { amountMinor: 200, currency: 'EUR' },
        { amountMinor: 50, currency: 'GBP' },
      ]),
    ).toEqual([
      { amountMinor: 150, currency: 'GBP' },
      { amountMinor: 200, currency: 'EUR' },
    ]);
  });
});

describe('splitMinor', () => {
  it('gives what is left over to the first parts', () => {
    expect(splitMinor(10_000, [1, 1, 1])).toEqual([3334, 3333, 3333]);
    expect(splitMinor(5, [1, 1, 1])).toEqual([2, 2, 1]);
  });

  it('gives nothing to a weight of nothing, even from what is left over', () => {
    expect(splitMinor(100, [0, 1, 2])).toEqual([0, 34, 66]);
  });

  it('stays exact at the largest amount the service records', () => {
    const parts = splitMinor(MAX_MONEY_MINOR, [MAX_MONEY_MINOR - 1, 1, 7]);
    expect(parts.reduce((sum, part) => sum + part, 0)).toBe(MAX_MONEY_MINOR);
  });

  it('refuses weights that share nothing out', () => {
    expect(() => splitMinor(100, [0, 0])).toThrow(RangeError);
    expect(() => splitMinor(100, [2, -1])).toThrow(RangeError);
  });
});
