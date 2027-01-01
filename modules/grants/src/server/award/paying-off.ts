// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a repayment pays off of the money recorded as owed on its grant (#1221).
// Payments keeps one receipt for one repayment, so that taking either out takes
// out the other. A repayment that covers more than one amount owed, or more
// than is owed, is therefore recorded in parts.

import type { OwedOnGrant } from '../programme/context.ts';

export interface RepaymentPart {
  /** What it pays off, or null for what is past everything owed. */
  readonly owedId: string | null;
  readonly amountMinor: number;
}

/**
 * The parts, the first agreed first, and how much is owed that waits for a write-off: nothing is
 * received against that until somebody has decided it.
 */
export function payingOff(
  amountMinor: number,
  owed: readonly OwedOnGrant[],
): { readonly parts: readonly RepaymentPart[]; readonly heldMinor: number } {
  const parts: RepaymentPart[] = [];
  let left = amountMinor;
  let heldMinor = 0;
  for (const { id, leftMinor, writeOffWaiting } of owed) {
    if (writeOffWaiting) {
      heldMinor += leftMinor;
      continue;
    }
    const paid = Math.min(left, leftMinor);
    if (paid > 0) parts.push({ owedId: id, amountMinor: paid });
    left -= paid;
  }
  if (left > 0) parts.push({ owedId: null, amountMinor: left });
  return { parts, heldMinor };
}
