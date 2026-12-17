// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading a history file's cells (#215): dates written the way the earlier
// system wrote them, amounts with or without a currency sign and thousands
// separators, and references. Shared by the browser, which shows a sample of
// what it read, and the API, which decides.

import { minorDigitsOf, type Currency } from '@pixel-scientists/domain/platform';

/** How a file writes a date that is not in ISO form: 03/04/2020 is 3 April or March 4. */
export const dateOrders = ['day_first', 'month_first'] as const;
export type DateOrder = (typeof dateOrders)[number];

const pad = (value: number) => String(value).padStart(2, '0');

function isoOf(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1) return null;
  return `${String(year)}-${pad(month)}-${pad(day)}`;
}

/**
 * The ISO date a cell holds, or null: 2020-04-03, 2020-04-03T10:00:00 and
 * 2020/04/03 always; 03/04/2020, 3-4-2020 and 03.04.2020 by `order`; a
 * two-digit year is not taken, since nobody can say which century it means.
 */
export function readDate(cell: string, order: DateOrder): string | null {
  const text = cell.trim();
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
    text,
  );
  if (iso !== null) return isoOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?: [\d:.]+)?$/.exec(text);
  if (local === null) return null;
  const [first, second, year] = [Number(local[1]), Number(local[2]), Number(local[3])];
  return order === 'day_first' ? isoOf(year, second, first) : isoOf(year, first, second);
}

/**
 * The amount a cell holds in `currency`'s minor units, or null: "£25,000",
 * "25000.50", "EUR 1,200", "1 200,00" is refused (a comma is a thousands
 * separator only). Never negative or zero.
 */
export function readAmount(cell: string, currency: Currency): number | null {
  const text = cell
    .trim()
    .replace(/^[A-Z]{3}\s*/, '')
    .replace(/\s*[A-Z]{3}$/, '')
    .replace(/^[£$€¥]\s*/, '');
  if (!/^\d{1,3}(,\d{3})*(\.\d+)?$|^\d+(\.\d+)?$/.test(text)) return null;
  const [whole = '0', fraction = ''] = text.replaceAll(',', '').split('.');
  const digits = minorDigitsOf(currency);
  if (fraction.length > digits && /[1-9]/.test(fraction.slice(digits))) return null;
  const minor = Number(whole + fraction.slice(0, digits).padEnd(digits, '0'));
  return Number.isSafeInteger(minor) && minor >= 1 ? minor : null;
}

/** A reference from the earlier system, as an application's external reference takes it. */
export const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;

/** An email address, loosely: the CRM decides whether a person has it. */
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
