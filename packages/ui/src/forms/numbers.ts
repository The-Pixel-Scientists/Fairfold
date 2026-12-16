// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Turning what a person types into the answer the engine expects, and back.
// Text that does not read as a number or an amount is passed on as typed, so
// the engine says what is wrong and the person's words stay on screen.

import { isCurrency, minorDigitsOf, type Currency } from '@pixel-scientists/domain/platform';

import type { FormMoney } from './types.ts';

const NUMBER = /^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
const WHOLE = /^(?:\d{1,3}(?:,\d{3})+|\d+)$/;

export const POUND = '£';

/** The sign shown beside an amount box: £, €, US$ and so on, or the code where there is none. */
export function currencySymbol(currency: Currency): string {
  const parts = new Intl.NumberFormat('en-GB', { style: 'currency', currency }).formatToParts(0);
  return parts.find((part) => part.type === 'currency')?.value ?? currency;
}

/** The currency in words for a screen reader: "pounds", "euros". */
export function currencyWords(currency: Currency): string {
  if (currency === 'GBP') return 'pounds';
  const name = new Intl.DisplayNames(['en-GB'], { type: 'currency' }).of(currency);
  return name ?? currency;
}

const digitsOf = (currency: string): number => (isCurrency(currency) ? minorDigitsOf(currency) : 2);

/** The text for a number answer, or for what was typed in its place. */
export function numberText(answer: unknown): string {
  if (typeof answer === 'number') return String(answer);
  return typeof answer === 'string' ? answer : '';
}

/** A number, or null for blank text, or the text itself when it is not a number. */
export function numberAnswer(text: string): number | string | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  return NUMBER.test(trimmed) ? Number(trimmed.replaceAll(',', '')) : text;
}

/** Major units for an amount in minor units: "25000", or "25000.50" when there are pence. */
export function amountText(answer: unknown): string {
  if (typeof answer === 'string') return answer;
  if (typeof answer !== 'object' || answer === null) return '';
  const { amountMinor, currency = 'GBP' } = answer as Partial<FormMoney>;
  if (typeof amountMinor !== 'number') return '';
  const digits = digitsOf(currency);
  const scale = 10 ** digits;
  const major = amountMinor / scale;
  return amountMinor % scale === 0 ? String(major) : major.toFixed(digits);
}

/**
 * An amount in minor units for text in major units, with or without the
 * currency's sign and commas; null for blank text; else the text as typed.
 */
export function amountAnswer(text: string, code = 'GBP'): FormMoney | string | null {
  const currency: Currency = isCurrency(code) ? code : 'GBP';
  const trimmed = text.trim().replace(currencySymbol(currency), '').trim();
  if (trimmed === '') return null;
  const digits = minorDigitsOf(currency);
  const [whole = '', fraction = '', ...rest] = trimmed.split('.');
  if (rest.length > 0 || !WHOLE.test(whole)) return text;
  if (fraction !== '' && (fraction.length > digits || !/^\d+$/.test(fraction))) return text;
  if (trimmed.endsWith('.')) return text;
  const amountMinor =
    Number(whole.replaceAll(',', '')) * 10 ** digits + Number(fraction.padEnd(digits, '0') || '0');
  return Number.isSafeInteger(amountMinor) ? { amountMinor, currency } : text;
}
