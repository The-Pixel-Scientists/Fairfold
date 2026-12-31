// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a condition of an award holds back, in the grantee's words, and which
// conditions the grantee has still to meet before a payment is made (#890).

import type { ApplicantAgreement } from '@pixel-scientists/grants/contracts';

import { reportDate } from './reportStanding.ts';
import { pounds } from './spendHistory.tsx';

export type AwardCondition = ApplicantAgreement['conditions'][number];

/** "payment 2, £4,250 due 1 May 2027", or "every payment" where it holds back all of them. */
export const heldPayment = (
  payment: NonNullable<AwardCondition['payment']> | null,
  currency: string,
): string =>
  payment === null
    ? 'every payment'
    : `payment ${String(payment.number)}, ${pounds(payment.amountMinor, currency)} due ${reportDate(payment.dueOn)}`;

/**
 * The conditions the grantee has still to meet before money moves. One met by
 * a report is left out, because the report itself is asked for. So is one
 * whose payment has been made already, and every one while the agreement
 * waits to be signed: signing comes first.
 */
export function toMeet({
  agreement,
  conditions,
  payments,
  closed,
  offerWithdrawn,
}: Pick<
  ApplicantAgreement,
  'agreement' | 'conditions' | 'payments' | 'closed' | 'offerWithdrawn'
>): AwardCondition[] {
  if (closed || offerWithdrawn || (agreement !== null && agreement.state !== 'accepted')) return [];
  return conditions.filter(({ state, reportId, payment }) => {
    if (state !== 'open' || reportId !== null) return false;
    // An older server does not say which payment, so any still to come may be the one.
    if (payment === null || payment === undefined) return payments.some(({ paid }) => !paid);
    return payments[payment.number - 1]?.paid !== true;
  });
}

/** What waits for a condition: "Holds back payment 2, £4,250 due 1 May 2027". */
export const heldWords = ({ payment }: AwardCondition, currency: string): string =>
  payment === undefined ? 'Holds back a payment' : `Holds back ${heldPayment(payment, currency)}`;
