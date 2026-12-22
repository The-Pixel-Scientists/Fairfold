// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Turning what a person types into the answer the engine expects, and back.
// Text that does not read as a number or an amount is passed on as typed, so
// the engine says what is wrong and the person's words stay on screen.

import {
  LANGUAGE,
  editableNumber,
  isCurrency,
  currencySign,
  plainNumber,
  minorDigitsOf,
  type Currency,
} from '@pixel-scientists/domain/platform';

import type { FormMoney } from './types.ts';

export const POUND = '£';

/** The sign shown beside an amount box: £, €, US$ and so on, or the code where there is none. */
export const currencySymbol = (currency: Currency): string => currencySign(currency);

/** An amount without its own currency's sign or code, before or after it. Another currency's stays, and is refused. */
function withoutSign(text: string, currency: Currency): string {
  for (const sign of [currencySymbol(currency), currency]) {
    if (text.startsWith(sign)) return text.slice(sign.length).trim();
    if (text.endsWith(sign)) return text.slice(0, -sign.length).trim();
  }
  return text;
}

/** The currency in words for a screen reader: "pounds", "euros". */
export function currencyWords(currency: Currency): string {
  if (currency === 'GBP') return 'pounds';
  const name = new Intl.DisplayNames([LANGUAGE], { type: 'currency' }).of(currency);
  return name ?? currency;
}

const digitsOf = (currency: string): number => (isCurrency(currency) ? minorDigitsOf(currency) : 2);

/** The text for a number answer, or for what was typed in its place. */
export function numberText(answer: unknown): string {
  if (typeof answer === 'number') return editableNumber(answer);
  return typeof answer === 'string' ? answer : '';
}

/** A number, or null for blank text, or the text itself when it is not a number. */
export function numberAnswer(text: string): number | string | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const plain = plainNumber(trimmed);
  return plain === null ? text : Number(plain);
}

/** Major units for an amount in minor units: "25000", or "25000.50" when there are pence, with the decimal mark in force. */
export function amountText(answer: unknown): string {
  if (typeof answer === 'string') return answer;
  if (typeof answer !== 'object' || answer === null) return '';
  const { amountMinor, currency = 'GBP' } = answer as Partial<FormMoney>;
  if (typeof amountMinor !== 'number') return '';
  const digits = digitsOf(currency);
  const scale = 10 ** digits;
  const major = amountMinor / scale;
  return editableNumber(amountMinor % scale === 0 ? major : major.toFixed(digits));
}

/**
 * An amount in minor units for text in major units, with or without the
 * currency's sign and marks between thousands; null for blank text; else the text as typed.
 */
export function amountAnswer(text: string, code = 'GBP'): FormMoney | string | null {
  const currency: Currency = isCurrency(code) ? code : 'GBP';
  const trimmed = withoutSign(text.trim(), currency);
  if (trimmed === '') return null;
  const digits = minorDigitsOf(currency);
  const plain = plainNumber(trimmed);
  if (plain === null || plain.startsWith('-')) return text;
  const [whole = '', fraction = ''] = plain.split('.');
  if (fraction.length > digits) return text;
  const amountMinor = Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, '0') || '0');
  return Number.isSafeInteger(amountMinor) ? { amountMinor, currency } : text;
}
