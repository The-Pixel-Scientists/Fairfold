// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How numbers, amounts, dates and times are written (ADR 0064). The words
// of the interface are English everywhere. What a funder chooses, and a
// member can choose for themselves, is the country whose conventions its
// figures follow: "25,000.50" or "25.000,50", "1 April 2027" or
// "April 1, 2027", "5pm" or "17:00".
//
// Every screen formats through this file. In a browser the choice is
// ambient: the apps set it from the session with setFormats(), and a
// function given no country reads it as it runs, so nothing passes it from
// screen to screen. A server answers many people at once, so there it is
// never ambient: setFormats() refuses, and a server passes the country it
// writes for, which `timeZone` already travels beside.
//
// A lint rule (eslint.config.js) keeps a fixed country out of
// Intl and toLocaleString() everywhere else. Sorting, lower-casing and names
// of places and currencies are the interface's words, not its figures: they
// use LANGUAGE.

import { z } from 'zod';

/** The language the interface is written in: for sorting, letter case, lists and names. Never for a figure. */
export const LANGUAGE = 'en-GB';

interface Conventions {
  readonly label: string;
  /** The locale whose number and amount conventions apply. No words come from it. */
  readonly numbers: string;
  /** An English locale for the order of a date, with English month names, which every browser has. */
  readonly dates: string;
  readonly clock: 12 | 24;
}

/** English in Europe: "1 April 2027", with English month names. */
const EUROPE = 'en-150';

/** The countries offered, by the tag that is stored. The United Kingdom's come first; the rest are in name order. */
export const formatCountries = {
  'en-GB': { label: 'United Kingdom', numbers: 'en-GB', dates: 'en-GB', clock: 12 },
  'en-AU': { label: 'Australia', numbers: 'en-AU', dates: 'en-AU', clock: 12 },
  'de-AT': { label: 'Austria', numbers: 'de-AT', dates: EUROPE, clock: 24 },
  'nl-BE': { label: 'Belgium', numbers: 'nl-BE', dates: EUROPE, clock: 24 },
  'en-CA': { label: 'Canada', numbers: 'en-CA', dates: 'en-CA', clock: 12 },
  'cs-CZ': { label: 'Czechia', numbers: 'cs-CZ', dates: EUROPE, clock: 24 },
  'da-DK': { label: 'Denmark', numbers: 'da-DK', dates: EUROPE, clock: 24 },
  'fi-FI': { label: 'Finland', numbers: 'fi-FI', dates: EUROPE, clock: 24 },
  'fr-FR': { label: 'France', numbers: 'fr-FR', dates: EUROPE, clock: 24 },
  'de-DE': { label: 'Germany', numbers: 'de-DE', dates: EUROPE, clock: 24 },
  'en-GH': { label: 'Ghana', numbers: 'en-GB', dates: 'en-GB', clock: 12 },
  'en-IN': { label: 'India', numbers: 'en-IN', dates: 'en-IN', clock: 12 },
  'en-IE': { label: 'Ireland', numbers: 'en-IE', dates: 'en-IE', clock: 12 },
  'it-IT': { label: 'Italy', numbers: 'it-IT', dates: EUROPE, clock: 24 },
  'en-KE': { label: 'Kenya', numbers: 'en-GB', dates: 'en-GB', clock: 12 },
  'nl-NL': { label: 'Netherlands', numbers: 'nl-NL', dates: EUROPE, clock: 24 },
  'en-NZ': { label: 'New Zealand', numbers: 'en-NZ', dates: 'en-NZ', clock: 12 },
  'en-NG': { label: 'Nigeria', numbers: 'en-GB', dates: 'en-GB', clock: 12 },
  'nb-NO': { label: 'Norway', numbers: 'nb-NO', dates: EUROPE, clock: 24 },
  'pl-PL': { label: 'Poland', numbers: 'pl-PL', dates: EUROPE, clock: 24 },
  'pt-PT': { label: 'Portugal', numbers: 'pt-PT', dates: EUROPE, clock: 24 },
  'en-SG': { label: 'Singapore', numbers: 'en-SG', dates: 'en-GB', clock: 12 },
  'en-ZA': { label: 'South Africa', numbers: 'en-ZA', dates: 'en-GB', clock: 24 },
  'es-ES': { label: 'Spain', numbers: 'es-ES', dates: EUROPE, clock: 24 },
  'sv-SE': { label: 'Sweden', numbers: 'sv-SE', dates: EUROPE, clock: 24 },
  'de-CH': { label: 'Switzerland', numbers: 'de-CH', dates: EUROPE, clock: 24 },
  'en-US': { label: 'United States', numbers: 'en-US', dates: 'en-US', clock: 12 },
} as const satisfies Record<string, Conventions>;

export type FormatCountry = keyof typeof formatCountries;

export const formatCountryIds = Object.keys(formatCountries) as [FormatCountry, ...FormatCountry[]];

export const formatCountrySchema = z.enum(formatCountryIds, {
  error: 'Choose a country from the list.',
});

/** What every funder has until it chooses. */
export const DEFAULT_FORMATS: FormatCountry = 'en-GB';

/** A stored choice, or the first after it that is one: a member's own, then the funder's, then the default. */
export function formatCountryOf(...stored: readonly (string | null | undefined)[]): FormatCountry {
  const found = stored.find(
    (value) => typeof value === 'string' && Object.hasOwn(formatCountries, value),
  );
  return (found as FormatCountry | undefined) ?? DEFAULT_FORMATS;
}

interface Ambient {
  /** The funder's, from its public page. */
  readonly funder: FormatCountry | null;
  /** The funder's, from the session of somebody signed in to it. */
  readonly organisation: FormatCountry | null;
  /** What the signed-in member chose for themselves. */
  readonly member: FormatCountry | null;
}

const ambient: Ambient = { funder: null, organisation: null, member: null };

/** Sets the browser's formats. The member's own wins over the funder's. Null takes one away. */
export function setFormats(chosen: Partial<Ambient>): void {
  if (!('document' in globalThis)) {
    throw new Error('A server writes for many people: pass the country to each format instead.');
  }
  Object.assign(ambient, chosen);
}

/** The formats in force where no country is passed. */
export const currentFormats = (): FormatCountry => ambient.member ?? organisationFormats();

/**
 * The funder's own formats, whatever the member reading the screen chose: for
 * a letter or a document written in a browser and sent to somebody else.
 */
export const organisationFormats = (): FormatCountry =>
  ambient.funder ?? ambient.organisation ?? DEFAULT_FORMATS;

/** The country of a choice of formats, by its two-letter code: every tag ends with it. */
export const countryOf = (formats: FormatCountry): string => formats.slice(-2);

/**
 * The organisation's own country, where a new address starts and which a list
 * of countries puts first, read as a screen is drawn.
 */
export const homeCountry = (): string => countryOf(organisationFormats());

const conventionsOf = (country: FormatCountry): Conventions => formatCountries[country];

const made = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();

/** One Intl object for each set of options: making one is slow, and a long table asks thousands of times. */
function once<F extends Intl.NumberFormat | Intl.DateTimeFormat>(key: string, make: () => F): F {
  const found = made.get(key);
  if (found !== undefined) return found as F;
  const format = make();
  made.set(key, format);
  return format;
}

const numbersIn = (country: FormatCountry, options: Intl.NumberFormatOptions): Intl.NumberFormat =>
  once(`n:${country}:${JSON.stringify(options)}`, () => {
    // Without this, some countries leave four-digit numbers ungrouped: "1000" above "10.000".
    return new Intl.NumberFormat(conventionsOf(country).numbers, {
      useGrouping: 'always',
      ...options,
    });
  });

/** "25,000.5", with the country's separators. */
export function formatNumber(
  value: number,
  options: Intl.NumberFormatOptions = {},
  country: FormatCountry = currentFormats(),
): string {
  return numbersIn(country, options).format(value);
}

/** A number format that follows the country in force each time it is used, so a screen can keep one. */
export interface NumberFormat {
  format(value: number, country?: FormatCountry): string;
}

export function numberFormatOf(options: Intl.NumberFormatOptions = {}): NumberFormat {
  return { format: (value, country) => formatNumber(value, options, country) };
}

/** The sign beside an amount: £, €, US$ and so on, or the code where there is none. */
export function currencySign(currency: string, country: FormatCountry = currentFormats()): string {
  const parts = numbersIn(country, { style: 'currency', currency }).formatToParts(0);
  return parts.find((part) => part.type === 'currency')?.value ?? currency;
}

/** The country's marks between thousands and before decimals, for reading what a person types. */
export function numberMarks(country: FormatCountry = currentFormats()): {
  readonly group: string;
  readonly decimal: string;
} {
  const parts = numbersIn(country, { minimumFractionDigits: 1 }).formatToParts(1234567.5);
  const mark = (type: string, otherwise: string) =>
    parts.find((part) => part.type === type)?.value ?? otherwise;
  return { group: mark('group', ','), decimal: mark('decimal', '.') };
}

const SPACES = /[\s\u00a0\u2009\u202f]/gu;

/**
 * A number a person typed, as plain digits with a full stop before any
 * decimals ("-25000.50"), or null where it does not read as one in the
 * country's way. Thousands may be left out, or marked with the country's
 * mark or a space, in the right places. So where a comma comes before
 * decimals "1.234" is 1234, and "1.23" is refused rather than guessed at.
 */
export function plainNumber(
  text: string,
  country: FormatCountry = currentFormats(),
): string | null {
  const { group, decimal } = numberMarks(country);
  const [whole = '', fraction, ...rest] = text.trim().split(decimal);
  if (rest.length > 0 || (fraction !== undefined && !/^\d+$/.test(fraction))) return null;
  // Apostrophes and spaces come in several kinds; a keyboard has one of each.
  const mark = /[’']/.test(group) ? "'" : group.replaceAll(SPACES, ' ');
  const typed = whole.replaceAll('’', "'").replaceAll(SPACES, ' ').replace(/^−/, '-');
  const digits = /^-?\d+$/.test(typed)
    ? typed
    : [mark, ' '].reduce<string | null>(
        (found, by) => found ?? withoutGroups(typed, by, country),
        null,
      );
  if (digits === null) return null;
  return fraction === undefined ? digits : `${digits}.${fraction}`;
}

/** "1,234,567" as "1234567", where each group has its full length: threes, or India's twos above the first three. */
function withoutGroups(text: string, by: string, country: FormatCountry): string | null {
  const [first = '', ...groups] = text.split(by);
  const last = groups.pop();
  const middle = conventionsOf(country).numbers === 'en-IN' ? /^\d{2,3}$/ : /^\d{3}$/;
  if (last === undefined || !/^-?\d{1,3}$/.test(first) || !/^\d{3}$/.test(last)) return null;
  return groups.every((part) => middle.test(part)) ? [first, ...groups, last].join('') : null;
}

/** An amount a person typed, as plainNumber() reads it, with any currency's sign or code beside it dropped. */
export const plainAmount = (
  text: string,
  country: FormatCountry = currentFormats(),
): string | null =>
  plainNumber(
    text
      .trim()
      .replace(/^(-?)(?:[A-Z]{0,3}\p{Sc}|[A-Z]{3})\s*/u, '$1')
      .replace(/\s*(?:[A-Z]{3}|\p{Sc})$/u, ''),
    country,
  );

/** A plain number as text to edit, with the country's decimal mark and no thousands: "25000,5". */
export function editableNumber(
  plain: number | string,
  country: FormatCountry = currentFormats(),
): string {
  return String(plain).replace('.', numberMarks(country).decimal);
}

/** A date format that follows the country in force each time it is used, so a screen can keep one. */
export interface DateFormat {
  format(date: Date | number, country?: FormatCountry): string;
}

const datesIn = (
  country: FormatCountry,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat =>
  once(`d:${country}:${JSON.stringify(options)}`, () => {
    const { dates } = conventionsOf(country);
    try {
      return new Intl.DateTimeFormat(dates, options);
    } catch {
      // A zone this browser does not know shows UK time.
      return new Intl.DateTimeFormat(dates, { ...options, timeZone: 'Europe/London' });
    }
  });

/** "Thursday 8 October", never "Thursday, 8 October", which some runtimes write. "Thursday, October 8" keeps its comma. */
const houseStyle = (words: string): string => words.replace(/^(\p{L}+), (?=\d)/u, '$1 ');

/**
 * A format for the date alone: "1 April 2027" or "April 1, 2027" for a long
 * one. Where a time of day is part of a sentence, use momentWords(), which
 * writes it in the house style.
 */
export function dateFormatOf(options: Intl.DateTimeFormatOptions): DateFormat {
  return {
    format: (date, country = currentFormats()) =>
      houseStyle(datesIn(country, options).format(date)),
  };
}

const LONG = { day: 'numeric', month: 'long', year: 'numeric' } as const;

const DAY = /^(\d{4})-(\d{2})-(\d{2})/;

/** A calendar date the API sends, `2027-04-01`, as "1 April 2027". Text that is not one is shown as it came. */
export function formatDay(
  iso: string,
  options: Intl.DateTimeFormatOptions = LONG,
  country: FormatCountry = currentFormats(),
): string {
  const day = DAY.exec(iso);
  const time = day === null ? Number.NaN : Date.parse(`${day[0]}T00:00:00Z`);
  if (Number.isNaN(time)) return iso;
  return houseStyle(datesIn(country, { ...options, timeZone: 'UTC' }).format(time));
}

/**
 * A time of day: "5pm" on the hour and "5:30pm", or "17:00" and "17:30" by
 * the 24-hour clock. `exact` keeps the minutes on the hour, "5:00pm", for a
 * record of when something happened.
 */
export function formatClock(
  hours: number,
  minutes: number,
  country: FormatCountry = currentFormats(),
  exact = false,
): string {
  const past = String(minutes).padStart(2, '0');
  if (conventionsOf(country).clock === 24) return `${String(hours).padStart(2, '0')}:${past}`;
  const hour = hours % 12 === 0 ? 12 : hours % 12;
  const shown = minutes === 0 && !exact ? '' : `:${past}`;
  return `${String(hour)}${shown}${hours < 12 ? 'am' : 'pm'}`;
}

const WALL = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
} as const;

/**
 * What the calendar and clock of `timeZone`, or of the browser itself where
 * none is given, say at a moment: `2027-02-02T09:00:00`. It is for working
 * with, never for reading, so no country changes it.
 */
export function wallClock(date: Date | number, timeZone?: string): string {
  const options = timeZone === undefined ? WALL : { ...WALL, timeZone };
  const parts = datesIn(DEFAULT_FORMATS, options).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${read('year').padStart(4, '0')}-${read('month')}-${read('day')}T${read('hour')}:${read('minute')}:${read('second')}`;
}

const LOCAL = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/;

/** A local time that carries no zone, `2027-02-02T09:00`, as its date and time of day in words. Null where it is not one. */
export function localWords(
  local: string,
  country: FormatCountry = currentFormats(),
  exact = false,
): { readonly day: string; readonly time: string } | null {
  const [, date = '', hours, minutes] = LOCAL.exec(local) ?? [];
  if (hours === undefined) return null;
  return {
    day: formatDay(date, LONG, country),
    time: formatClock(Number(hours), Number(minutes), country, exact),
  };
}

/** The date and the time of day of a moment, each in words, on the wall clock of `timeZone` or the browser's own. */
export function momentWords(
  date: Date | number,
  timeZone?: string,
  country: FormatCountry = currentFormats(),
  exact = false,
): { readonly day: string; readonly time: string } {
  const words = localWords(wallClock(date, timeZone), country, exact);
  // An invalid date reaches here only from a broken answer, and is shown as nothing.
  return words ?? { day: '', time: '' };
}
