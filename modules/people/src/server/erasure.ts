// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people module's contribution to erasure (ADR 0016, ADR 0027). An
// erased person's applications are cleared at once, through the same
// database function the organisation's own schedule uses (migration 0416):
// their files, answers, equality answers and everything written about them
// go, with the link to them. The ids, days and scores that stay name nobody.
//
// It runs as the erasure job, after the party module's contribution. The
// function checks for itself that the person is erased, and this skips one
// party.is_erased() does not call so. It runs whether or not the tool is
// switched on, and a repeat finds nothing to clear.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { clearCandidate } from './clearing.ts';
import { peopleDb, type Tx } from './context.ts';

async function isErased(tx: Tx, partyId: string): Promise<boolean> {
  const { erased } = await tx
    .selectNoFrom((eb) =>
      eb
        .fn<boolean>('party.is_erased', [
          eb.fn<string>('app.current_tenant_id', []),
          eb.cast<string>(eb.val(partyId), 'uuid'),
        ])
        .as('erased'),
    )
    .executeTakeFirstOrThrow();
  return erased;
}

export const peopleErasure: ErasureContribution<'people', Tx> = {
  module: 'people',
  async erase(tx, subjects) {
    let cleared = 0;
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      const candidates = await peopleDb(tx)
        .selectFrom('people.candidate')
        .select('id')
        .where('person_id', '=', partyId)
        .orderBy('id')
        .execute();
      for (const { id } of candidates) if (await clearCandidate(tx, id)) cleared += 1;
    }
    return { 'people.candidate': cleared };
  },
};
