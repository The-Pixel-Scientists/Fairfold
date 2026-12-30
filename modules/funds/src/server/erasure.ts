// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's contribution to erasure (ADR 0016, ADR 0027, ADR 0133):
// what was written about what an erased donor said is emptied, on the views
// that were taken out too. Their answers stay, as the record of how the
// organisation decided, and so does the fund itself: what the money may be
// spent on still binds the charity. With the party erased they name nobody.
//
// It runs as the erasure job, after the party module's contribution. The
// worker holds the right to write the notes and nothing else (migration
// 0563), and the database refuses new words about an erased donor. A party
// that party.is_erased() does not call erased in this transaction's tenant
// is skipped, so nothing is cleared early and nothing of another tenant is
// touched. It runs whether or not the tenant has the module switched on,
// and a repeat clears nothing further.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { fundsDb, type Tx } from './context.ts';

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

export const fundsErasure: ErasureContribution<'funds', Tx> = {
  module: 'funds',
  async erase(tx, subjects) {
    let views = 0;
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      const emptied = await fundsDb(tx)
        .updateTable('funds.donor_view')
        .set({ note: '' })
        .where('donor_party_id', '=', partyId)
        .where('note', '<>', '')
        .returning('id')
        .execute();
      views += emptied.length;
    }
    return { 'funds.donor_view': views };
  },
};
