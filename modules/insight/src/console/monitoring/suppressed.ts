// SPDX-License-Identifier: AGPL-3.0-or-later

import { HIDDEN_FIGURE } from '../../contracts/index.ts';
import type { MonitoringCell } from '../../contracts/index.ts';

/** A cell in words: its count, or that it is hidden. Never a number for a hidden cell. */
export function cellText(cell: MonitoringCell): string {
  return cell.suppressed ? HIDDEN_FIGURE : cell.count.toLocaleString('en-GB');
}

/**
 * A shown count as a percentage of a shown total, or null when either is
 * hidden or nobody is in the total. Only figures already on the page go in,
 * so nothing hidden can come out.
 */
export function shareOf(cell: MonitoringCell, total: MonitoringCell): number | null {
  if (cell.suppressed || total.suppressed || total.count === 0) return null;
  return (cell.count / total.count) * 100;
}

/** A share as a whole percentage. */
export const shareText = (share: number): string => `${String(Math.round(share))}%`;
