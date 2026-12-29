// SPDX-License-Identifier: AGPL-3.0-or-later

import { currencySchema, minorDigitsOf } from '@pixel-scientists/domain/platform';

/** An amount as a service writes it, such as `-12.50`, in minor units; null for one that is not. */
export function minorOf(value: string, currency: string): number | null {
  const known = currencySchema.safeParse(currency);
  const found = /^(-?)(\d{1,10})(?:\.(\d{1,6}))?$/.exec(value.trim());
  if (!known.success || found === null) return null;
  const [, sign, whole = '', rest = ''] = found;
  const digits = minorDigitsOf(known.data);
  if (/[1-9]/.test(rest.slice(digits))) return null;
  const amount =
    Number(whole) * 10 ** digits + Number(rest.slice(0, digits).padEnd(digits, '0') || '0');
  // Never minus zero, which is not equal to zero everywhere.
  return sign === '-' && amount > 0 ? -amount : amount;
}
