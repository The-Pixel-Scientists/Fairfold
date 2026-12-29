// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a person says about each payment before it is recorded: whose it is,
// and what it is for. Each starts from what the service found.

import { splitName } from '@pixel-scientists/domain/platform';
import type { FoundParty } from '@pixel-scientists/ui';

import { incomingKinds, newDonorSchema, returnedKinds } from '../../contracts/index.ts';
import type { GiftBrief, NewDonor, PaymentRow, RecordPayments } from '../../contracts/index.ts';

/** `same` is a gift recorded by hand that was this money all along. */
export type Whose = 'same' | 'found' | 'picked' | 'new' | 'unnamed';

export interface Choice {
  readonly whose: Whose;
  readonly picked: FoundParty | null;
  /** The gift it was all along: the one that was found, or one somebody chose. */
  readonly same: GiftBrief | null;
  readonly campaignId: string | null;
  readonly fundId: string | null;
}

export const cameIn = (row: PaymentRow): boolean =>
  row.status === 'waiting' && incomingKinds.includes(row.kind);
export const wentBack = (row: PaymentRow): boolean =>
  row.status === 'waiting' && returnedKinds.includes(row.kind);

/** The person this payment could add to the shared record, where it says enough about them. */
export function personIn(row: PaymentRow, mayAdd: boolean): NewDonor | null {
  if (!mayAdd || row.match === null || row.match.by === 'email') return null;
  const person = newDonorSchema.safeParse({ ...splitName(row.payerName), email: row.payerEmail });
  return person.success ? person.data : null;
}

export function firstChoice(row: PaymentRow, mayAdd: boolean): Choice {
  const { match } = row;
  const person = personIn(row, mayAdd);
  return {
    whose: match?.same
      ? 'same'
      : match?.donor
        ? 'found'
        : person === null || person.email === ''
          ? 'unnamed'
          : 'new',
    picked: null,
    same: match?.same ?? null,
    campaignId: match?.campaign?.id ?? null,
    fundId: match?.fund?.id ?? null,
  };
}

/** What is sent for a payment that becomes a gift. */
export function toRecord(
  row: PaymentRow,
  { whose, picked, campaignId, fundId }: Choice,
  mayAdd: boolean,
): RecordPayments['payments'][number] {
  const donorId =
    whose === 'found'
      ? (row.match?.donor?.id ?? null)
      : whose === 'picked'
        ? (picked?.id ?? null)
        : null;
  return {
    paymentId: row.id,
    donorId,
    newDonor: whose === 'new' ? personIn(row, mayAdd) : null,
    promiseId: whose === 'found' ? (row.match?.promiseId ?? null) : null,
    campaignId,
    fundId,
  };
}
