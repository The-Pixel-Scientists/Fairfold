// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money in every contract, table and export (ADR 0016): a whole number of the
// currency's minor unit with its ISO 4217 code, never a decimal or a float.
// A funder sets its base currency, the one totals are given in, and the
// currencies it awards in (#144). An amount in another currency is turned
// into the base currency only by a rate someone recorded, never silently.

import { z } from 'zod';
import { formatNumber, LANGUAGE, type FormatCountry } from './formats.ts';

import { messages } from './messages.ts';

/**
 * The currencies Fairfold takes, each with the digits after its decimal
 * point (its ISO 4217 minor unit): those funders award grants in.
 */
const minorDigits = {
  GBP: 2,
  EUR: 2,
  USD: 2,
  CAD: 2,
  AUD: 2,
  NZD: 2,
  CHF: 2,
  SEK: 2,
  NOK: 2,
  DKK: 2,
  PLN: 2,
  CZK: 2,
  HUF: 2,
  RON: 2,
  JPY: 0,
  KRW: 0,
  CNY: 2,
  HKD: 2,
  SGD: 2,
  TWD: 2,
  INR: 2,
  PKR: 2,
  BDT: 2,
  LKR: 2,
  NPR: 2,
  MYR: 2,
  IDR: 2,
  PHP: 2,
  THB: 2,
  VND: 0,
  AED: 2,
  SAR: 2,
  QAR: 2,
  ILS: 2,
  TRY: 2,
  EGP: 2,
  MAD: 2,
  NGN: 2,
  GHS: 2,
  KES: 2,
  UGX: 0,
  TZS: 2,
  RWF: 0,
  ETB: 2,
  ZAR: 2,
  ZMW: 2,
  MWK: 2,
  XOF: 0,
  XAF: 0,
  BRL: 2,
  MXN: 2,
  ARS: 2,
  CLP: 0,
  COP: 2,
  PEN: 2,
} as const;

export type Currency = keyof typeof minorDigits;

/** Every currency Fairfold takes, pounds first, as ISO 4217 codes. */
export const currencies = Object.keys(minorDigits) as [Currency, ...Currency[]];

/** Whether `code` is a currency Fairfold takes. */
export const isCurrency = (code: string): code is Currency => Object.hasOwn(minorDigits, code);

/** A stored currency code, which the API only ever writes from this list. */
export function currencyOf(code: string): Currency {
  if (!isCurrency(code))
    throw new Error(`A stored amount is in ${code}, which Fairfold does not know.`);
  return code;
}

/** Digits after the decimal point in `currency`: 2 for pounds, 0 for yen. */
export const minorDigitsOf = (currency: Currency): number => minorDigits[currency];

export const currencySchema = z.enum(currencies, { error: messages.currency });

export const moneySchema = z.strictObject({
  /** In the currency's minor unit: pence for GBP. */
  amountMinor: z.int(),
  currency: currencySchema,
});

export type Money = z.infer<typeof moneySchema>;

/** An amount in major units, as 360Giving and spreadsheets write it: 2500050 pence is 25000.5. */
export function majorUnits(money: Money): number {
  return money.amountMinor / 10 ** minorDigits[money.currency];
}

/** For a spreadsheet or another system: "25000.50" with the currency's own decimal places, so none for yen. */
export function plainMoney({ amountMinor, currency }: Money): string {
  const digits = minorDigits[currency];
  const text = String(Math.abs(amountMinor)).padStart(digits + 1, '0');
  const sign = amountMinor < 0 ? '-' : '';
  if (digits === 0) return `${sign}${text}`;
  return `${sign}${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/** Minor units for "25000.5" as `plainAmount` leaves it, or null for one below zero or finer than the currency goes. */
export function minorFrom(plain: string, currency: Currency): number | null {
  const digits = minorDigits[currency];
  const [, whole, fraction = ''] = /^(\d+)(?:\.(\d+))?$/.exec(plain) ?? [];
  if (whole === undefined || fraction.length > digits) return null;
  const minor = Number(whole + fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(minor) ? minor : null;
}

/** As the content style guide writes it: "£25,000", with pence only when there are some, in the country's own figures. */
export function formatMoney(money: Money, country?: FormatCountry): string {
  const digits = minorDigits[money.currency];
  const scale = 10 ** digits;
  const fractionDigits = money.amountMinor % scale === 0 ? 0 : digits;
  return formatNumber(
    money.amountMinor / scale,
    {
      style: 'currency',
      currency: money.currency,
      currencyDisplay: 'symbol',
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    },
    country,
  );
}

/** The currency in words, for a picker: "EUR, Euro". */
export function currencyName(currency: Currency): string {
  const name = new Intl.DisplayNames([LANGUAGE], { type: 'currency' }).of(currency);
  return name === undefined || name === currency ? currency : `${currency}, ${name}`;
}

/** The currency as a sentence has it: "pounds", "Euro", "US Dollar". */
export function currencyWords(currency: Currency): string {
  if (currency === 'GBP') return 'pounds';
  return new Intl.DisplayNames([LANGUAGE], { type: 'currency' }).of(currency) ?? currency;
}

/** The most decimal places a recorded rate keeps. */
export const RATE_PLACES = 8;

/**
 * A rate as staff record it: how many units of the base currency one unit
 * of the other buys, as a decimal, positive, with at most eight places.
 */
export const rateSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,7})(\.\d{1,8})?$/, { error: messages.rate })
  .refine((rate) => /[1-9]/.test(rate), { error: messages.rate });

/**
 * `money` in `base` by `rate` (units of base per unit of money's currency),
 * rounded half away from zero to the base's minor unit. Exact: the sum is
 * done in whole numbers, so no float ever rounds an amount.
 */
export function convert(money: Money, rate: string, base: Currency): Money {
  if (money.currency === base) return money;
  const [whole = '0', fraction = ''] = rate.split('.');
  const scaledRate = BigInt(whole + fraction.padEnd(RATE_PLACES, '0'));
  const numerator = BigInt(money.amountMinor) * scaledRate * 10n ** BigInt(minorDigits[base]);
  const denominator = 10n ** BigInt(minorDigits[money.currency] + RATE_PLACES);
  const negative = numerator < 0n;
  const size = negative ? -numerator : numerator;
  const rounded = (size * 2n + denominator) / (denominator * 2n);
  return { amountMinor: Number(negative ? -rounded : rounded), currency: base };
}

/** Totals of `amounts` for each currency, in the order each first appears. Never added across currencies. */
export function totalsByCurrency(amounts: readonly Money[]): Money[] {
  const totals = new Map<Currency, number>();
  for (const { amountMinor, currency } of amounts) {
    totals.set(currency, (totals.get(currency) ?? 0) + amountMinor);
  }
  return [...totals].map(([currency, amountMinor]) => ({ amountMinor, currency }));
}

/**
 * The most an amount the service records or acts on may be, in minor units
 * (ADR 0041): a billion pounds. Every money column carries the same bound.
 */
export const MAX_MONEY_MINOR = 100_000_000_000;

/**
 * Splits `totalMinor` by `weights`, exactly (ADR 0041): each part is its
 * share rounded down, then what is left goes one minor unit at a time to
 * the parts in order, starting with the first. A weight of nothing gets
 * nothing, so it takes none of what is left either. The parts always add up
 * to the total. Weights are whole numbers, and at least one is above zero.
 */
export function splitMinor(totalMinor: number, weights: readonly number[]): number[] {
  const whole = weights.reduce((sum, weight) => sum + BigInt(weight), 0n);
  if (whole <= 0n || weights.some((weight) => weight < 0)) {
    throw new RangeError('A split needs weights of zero or more, with one above zero.');
  }
  const parts = weights.map((weight) => Number((BigInt(totalMinor) * BigInt(weight)) / whole));
  let left = totalMinor - parts.reduce((sum, part) => sum + part, 0);
  for (let index = 0; left > 0; index = (index + 1) % parts.length) {
    if (weights[index] === 0) continue;
    parts[index] = (parts[index] ?? 0) + 1;
    left -= 1;
  }
  return parts;
}
