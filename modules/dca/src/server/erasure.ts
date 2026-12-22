// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Activities' contribution to erasure (ADR 0016, ADR 0027): the notes
// written about an erased person as a partner, a supplier or someone given
// help are emptied. The rows stay as the record of what the charity did,
// bought and agreed, and with the party erased they name nobody.
//
// It runs as the erasure job, after the party module's contribution. The
// worker holds the right to write the notes and nothing else (migration
// 0412), and the database refuses new words about an erased party. A party
// that party.is_erased() does not call erased in this transaction's tenant
// is skipped, so nothing is cleared early and nothing of another tenant is
// touched. It runs whether or not the tenant has the module switched on,
// and a repeat clears nothing further.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { dcaDb, type Tx } from './context.ts';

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

export const dcaErasure: ErasureContribution<'dca', Tx> = {
  module: 'dca',
  async erase(tx, subjects) {
    const counts = { 'dca.partner': 0, 'dca.quote': 0, 'dca.support': 0 };
    const db = dcaDb(tx);
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      const partners = await db
        .updateTable('dca.partner')
        .set({ note: '' })
        .where('party_id', '=', partyId)
        .where('note', '<>', '')
        .returning('id')
        .execute();
      const quotes = await db
        .updateTable('dca.quote')
        .set({ note: '' })
        .where('supplier_party_id', '=', partyId)
        .where('note', '<>', '')
        .returning('id')
        .execute();
      const support = await db
        .updateTable('dca.support')
        .set({ note: '' })
        .where('grantee_party_id', '=', partyId)
        .where('note', '<>', '')
        .returning('id')
        .execute();
      counts['dca.partner'] += partners.length;
      counts['dca.quote'] += quotes.length;
      counts['dca.support'] += support.length;
    }
    return counts;
  },
};
