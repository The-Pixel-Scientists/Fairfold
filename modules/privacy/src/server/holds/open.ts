// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether a person is under a legal hold, for the erasure engine (ADR 0070).

import type { ErasureHold } from '@pixel-scientists/domain/platform/subject-access';

import { privacyDb, type Tx } from '../context.ts';

/**
 * Makes placing a hold and erasing the same person take turns: whichever
 * comes second waits for the first to commit, and then sees what it did.
 */
export async function lockHolds(tx: Tx, personIds: readonly string[]): Promise<void> {
  // In id order, so two callers with the same people never wait for each other.
  for (const personId of [...personIds].sort()) {
    await tx
      .selectNoFrom((eb) =>
        eb
          .fn('pg_advisory_xact_lock', [
            eb.fn('hashtextextended', [eb.val(`privacy.legal_hold:${personId}`), eb.val(0)]),
          ])
          .as('locked'),
      )
      .execute();
  }
}

/** Whether any of these people is under an open hold, whatever its review date says. */
export async function isHeld(tx: Tx, personIds: readonly string[]): Promise<boolean> {
  if (personIds.length === 0) return false;
  const open = await privacyDb(tx)
    .selectFrom('privacy.legal_hold')
    .select('id')
    .where('person_id', 'in', [...personIds])
    .where('lifted_at', 'is', null)
    .limit(1)
    .executeTakeFirst();
  return open !== undefined;
}

/** privacy's answer to the erasure engine, whether or not the tenant has the module on. */
export const privacyHold: ErasureHold<Tx> = async (tx, partyIds) => {
  await lockHolds(tx, partyIds);
  return isHeld(tx, partyIds);
};
