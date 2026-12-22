// SPDX-License-Identifier: AGPL-3.0-or-later

import { dateFormatOf } from '@pixel-scientists/domain/platform';

const short = dateFormatOf({ month: 'short', timeZone: 'UTC' });
const full = dateFormatOf({
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const start = (month: string) => new Date(`${month}-01T00:00:00Z`);

/** `2026-04` as "Apr". */
export const shortMonth = (month: string) => short.format(start(month));

/** `2026-04` as "April 2026". */
export const monthName = (month: string) => full.format(start(month));

/** A file's size, such as "240 KB". */
export function sizeText(bytes: number): string {
  return bytes < 1_000_000
    ? `${String(Math.max(1, Math.round(bytes / 1000)))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;
}
