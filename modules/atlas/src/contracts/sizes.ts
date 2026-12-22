// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words for a size of grant, which the table, the file and the choices
// on a page all use. Sizes are the bands between a workspace's own amounts.

import { currencyOf, formatMoney } from '@pixel-scientists/domain/platform';

/** "Under £1,000", "£1,000 to £10,000" and "£1,000,000 or more". */
export function sizeName(size: number, edges: readonly number[], currency: string): string {
  const money = (amountMinor: number) =>
    formatMoney({ amountMinor, currency: currencyOf(currency) });
  const [low, high] = [edges[size - 1], edges[size]];
  if (high === undefined) return `${money(low ?? 0)} or more`;
  return low === undefined ? `Under ${money(high)}` : `${money(low)} to ${money(high)}`;
}
