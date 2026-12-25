// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from 'vitest';

import { countryChoices, countryCodes } from './countries.ts';
import {
  countryOf,
  currentFormats,
  dateFormatOf,
  editableNumber,
  formatClock,
  formatCountries,
  formatCountryIds,
  formatCountryOf,
  formatDay,
  formatNumber,
  homeCountry,
  localWords,
  momentWords,
  numberFormatOf,
  organisationFormats,
  plainAmount,
  plainNumber,
  setFormats,
  wallClock,
} from './formats.ts';
import { formatMoney } from './money.ts';

/** Browsers and Node part thousands with several kinds of space. */
const spaced = (text: string) => text.replaceAll(/[\u00a0\u202f]/gu, ' ');

const inBrowser = () => {
  vi.stubGlobal('document', {});
};

afterEach(() => {
  inBrowser();
  setFormats({ funder: null, organisation: null, member: null });
  vi.unstubAllGlobals();
});

describe('what a country changes', () => {
  it('writes numbers and money in its way', () => {
    const money = { amountMinor: 123_456_750, currency: 'EUR' } as const;
    expect(formatNumber(1234567.5)).toBe('1,234,567.5');
    expect(formatNumber(1234567.5, {}, 'de-DE')).toBe('1.234.567,5');
    expect(formatNumber(1234567.5, {}, 'en-IN')).toBe('12,34,567.5');
    expect(formatMoney(money)).toBe('€1,234,567.50');
    expect(spaced(formatMoney(money, 'de-DE'))).toBe('1.234.567,50 €');
    expect(spaced(formatMoney(money, 'fr-FR'))).toBe('1 234 567,50 €');
  });

  it('marks thousands in a four-digit number everywhere, so a column of figures lines up', () => {
    for (const country of formatCountryIds) {
      expect(formatNumber(1234, {}, country), country).toMatch(/^1\D234$/);
    }
  });

  it('orders a date, always with the month in English', () => {
    expect(formatDay('2027-04-01')).toBe('1 April 2027');
    expect(formatDay('2027-04-01', undefined, 'en-US')).toBe('April 1, 2027');
    expect(formatDay('2027-04-01', undefined, 'de-DE')).toBe('1 April 2027');
    for (const country of formatCountryIds) {
      expect(formatDay('2027-04-01', undefined, country), country).toContain('April');
    }
  });

  it('shows text that is not a date as it came', () => {
    expect(formatDay('soon')).toBe('soon');
    expect(formatDay('2027-13-45')).toBe('2027-13-45');
  });

  it('writes a time by its clock', () => {
    expect([formatClock(17, 0), formatClock(17, 5), formatClock(0, 0)]).toEqual([
      '5pm',
      '5:05pm',
      '12am',
    ]);
    expect(formatClock(17, 0, 'en-GB', true)).toBe('5:00pm');
    expect([formatClock(17, 0, 'fr-FR'), formatClock(9, 5, 'fr-FR')]).toEqual(['17:00', '09:05']);
  });

  it('writes a moment on the clock of its zone, and in UK time where the zone is not one', () => {
    const moment = new Date('2027-07-01T16:00:00Z');
    expect(momentWords(moment, 'Europe/London')).toEqual({ day: '1 July 2027', time: '5pm' });
    expect(momentWords(moment, 'Europe/Berlin', 'de-DE')).toEqual({
      day: '1 July 2027',
      time: '18:00',
    });
    expect(momentWords(moment, 'Not/AZone').time).toBe('5pm');
    expect(wallClock(moment, 'Asia/Kolkata')).toBe('2027-07-01T21:30:00');
    expect(localWords('2027-02-02T09:00')).toEqual({ day: '2 February 2027', time: '9am' });
    expect(localWords('2027-02-02')).toBeNull();
  });
});

describe('reading what a person types', () => {
  it.each([
    ['en-GB', '25,000.50', '25000.50'],
    ['en-GB', '25000', '25000'],
    ['en-GB', '-1,200', '-1200'],
    ['en-GB', '1 200', '1200'],
    ['de-DE', '25.000,50', '25000.50'],
    ['de-DE', '1.234', '1234'],
    ['fr-FR', '25 000,5', '25000.5'],
    ['fr-FR', '25\u202f000,5', '25000.5'],
    ['de-CH', "25'000.5", '25000.5'],
    ['de-CH', '25’000.5', '25000.5'],
    ['en-IN', '12,34,567', '1234567'],
  ] as const)('in %s reads %s as %s', (country, text, plain) => {
    expect(plainNumber(text, country)).toBe(plain);
  });

  it.each([
    ['en-GB', '1.234,50'],
    ['en-GB', '1,23'],
    ['en-GB', '1.2.3'],
    ['en-GB', '5.'],
    ['en-GB', '12,34,567'],
    ['en-GB', 'five'],
    ['en-GB', ''],
    ['de-DE', '1.23'],
    ['de-DE', '25000.50'],
    ['de-DE', '1,234.50'],
  ] as const)('in %s refuses %s rather than guess', (country, text) => {
    expect(plainNumber(text, country)).toBeNull();
  });

  it('reads back every number it writes', () => {
    for (const country of formatCountryIds) {
      for (const value of [0, 7, 1234, 98_765.4, 1_234_567.25]) {
        expect(Number(plainNumber(formatNumber(value, {}, country), country)), country).toBe(value);
        expect(Number(plainNumber(editableNumber(value, country), country)), country).toBe(value);
      }
    }
  });

  it('drops a currency sign or code beside an amount', () => {
    expect(
      ['£1,200', 'EUR 1,200', '1,200 €', 'US$1,200', '1,200'].map((t) => plainAmount(t)),
    ).toEqual(Array(5).fill('1200'));
    expect(plainAmount('about 1,200')).toBeNull();
  });
});

describe('the formats in force', () => {
  it("are a member's own, then the funder's, then the default", () => {
    inBrowser();
    const numbers = numberFormatOf();
    const dates = dateFormatOf({ dateStyle: 'long', timeZone: 'UTC' });
    const day = Date.UTC(2027, 3, 1);
    expect(currentFormats()).toBe('en-GB');
    setFormats({ funder: 'de-DE' });
    expect(numbers.format(1234.5)).toBe('1.234,5');
    setFormats({ member: 'en-US' });
    expect([numbers.format(1234.5), dates.format(day)]).toEqual(['1,234.5', 'April 1, 2027']);
    expect(organisationFormats()).toBe('de-DE');
    setFormats({ member: null });
    expect(currentFormats()).toBe('de-DE');
  });

  it('say which country the organisation is in, whatever a member chose to read in', () => {
    inBrowser();
    expect([homeCountry(), countryChoices()[0]?.code]).toEqual(['GB', 'GB']);
    setFormats({ organisation: 'en-IE', member: 'en-US' });
    expect(organisationFormats()).toBe('en-IE');
    expect(homeCountry()).toBe('IE');
    const choices = countryChoices().map(({ code }) => code);
    expect(choices.slice(0, 2)).toEqual(['IE', 'AF']);
    expect(new Set(choices).size).toBe(countryCodes.length);
    for (const formats of formatCountryIds) expect(countryCodes).toContain(countryOf(formats));
  });

  it('are never set on a server, which answers many people at once', () => {
    vi.stubGlobal('document', undefined);
    Reflect.deleteProperty(globalThis, 'document');
    expect(() => {
      setFormats({ funder: 'de-DE' });
    }).toThrow('A server writes for many people');
  });

  it('read a stored choice, and pass over one that is not offered', () => {
    expect(formatCountryOf('fr-FR', 'de-DE')).toBe('fr-FR');
    expect(formatCountryOf(null, 'de-DE')).toBe('de-DE');
    expect(formatCountryOf('xx-XX', undefined)).toBe('en-GB');
    expect(formatCountryOf('toString')).toBe('en-GB');
  });

  it('are offered by country, the United Kingdom first and the rest by name', () => {
    const [first, ...rest] = Object.values(formatCountries).map(({ label }) => label);
    expect(first).toBe('United Kingdom');
    expect(rest).toEqual([...rest].sort());
  });
});

describe('a day with its weekday', () => {
  const words = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const;

  it('has no comma before the day of the month, in every runtime', () => {
    expect(formatDay('2026-12-19', words, 'en-GB')).toBe('Saturday 19 December 2026');
    expect(formatDay('2026-12-19', words, 'de-DE')).toBe('Saturday 19 December 2026');
    expect(formatDay('2026-12-19', words, 'en-US')).toBe('Saturday, December 19, 2026');
  });
});
