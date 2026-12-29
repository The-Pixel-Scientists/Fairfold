// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  customValueWords,
  formatDay,
  formatNumber,
  type Currency,
  type CustomField,
  type CustomValue,
} from '@pixel-scientists/domain/platform';

/** A value as the record shows it: a date in words, a number with separators, choices by name. */
export function shownValue(
  field: CustomField,
  value: CustomValue | undefined,
  currency: Currency = 'GBP',
): string {
  if (value === undefined || value === null) return '';
  if (field.type === 'date' && typeof value === 'string') {
    return formatDay(value);
  }
  if (field.type === 'number' && typeof value === 'number') return formatNumber(value);
  return customValueWords(field, value, currency);
}
