// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' contribution to erasure (ADR 0016, ADR 0027, ADR 0043): the
// sealed bank details of an erased payee. Every version of theirs that no
// payment run used loses its details, whatever its status; the row stays
// with its ids, dates and codes. A version a run used keeps its details as
// the record of where the money went, for as long as the payment is kept
// (ADR 0043: at least 7 years from the payment), and the database refuses
// to delete them. Payment requests, run items and references hold ids,
// amounts, dates and codes: they stay, and with the party erased they name
// nobody.
//
// It runs as the erasure job, after the party module's contribution. The
// worker holds the right to set account_number alone; the update trigger
// clears the rest (migration 0391), and the database refuses any other
// change to an erased payee's version. A party that party.is_erased() does
// not call erased in this transaction's tenant is skipped, so nothing is
// deleted early and nothing of another tenant is touched. It runs whether
// or not the tenant has the module switched on, and a repeat deletes
// nothing further.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { financeDb, type Tx } from './context.ts';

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

export const financeErasure: ErasureContribution<'finance', Tx> = {
  module: 'finance',
  async erase(tx, subjects) {
    let deleted = 0;
    const db = financeDb(tx);
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      const rows = await db
        .updateTable('finance.bank_account_version as v')
        .set({ account_number: null })
        .where('v.payee_party_id', '=', partyId)
        .where('v.details_deleted_at', 'is', null)
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('finance.payment_run_item as i')
                .select('i.id')
                .whereRef('i.tenant_id', '=', 'v.tenant_id')
                .whereRef('i.bank_account_version_id', '=', 'v.id'),
            ),
          ),
        )
        .returning('v.id')
        .execute();
      deleted += rows.length;
    }
    return { 'finance.bank_account_version': deleted };
  },
};
