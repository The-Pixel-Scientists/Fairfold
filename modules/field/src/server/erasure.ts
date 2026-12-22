// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's contribution to erasure (ADR 0016, ADR 0027, ADR 0080).
// Answers still waiting about an erased party are discarded, and the
// packets out about them are closed, so nothing can come back. The copy on
// the phone itself goes when its member is next online or when it runs out,
// whichever is first; until then only the member's passcode opens it.
//
// It runs as the erasure job, after the party module's contribution. A
// party that party.is_erased() does not call erased in this transaction's
// tenant is skipped. A repeat clears nothing further.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { fieldDb, type Tx } from './context.ts';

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

export const fieldErasure: ErasureContribution<'field', Tx> = {
  module: 'field',
  async erase(tx, subjects) {
    const db = fieldDb(tx);
    let packets = 0;
    let submissions = 0;
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      const dropped = await db
        .updateTable('field.submission')
        .set({ status: 'discarded', answers: '{}' })
        .where('subject_party_id', '=', partyId)
        .where('status', '=', 'waiting')
        .returning('id')
        .execute();
      submissions += dropped.length;
      const closed = await db
        .updateTable('field.packet')
        .set((eb) => ({
          base: '{}',
          closed_at: eb.fn.coalesce('closed_at', eb.fn<Date>('now', [])),
        }))
        .where('subject_party_id', '=', partyId)
        .where((eb) =>
          eb.or([
            eb('closed_at', 'is', null),
            eb('base', '<>', eb.cast(eb.val('{}'), 'jsonb')),
          ]),
        )
        .returning('id')
        .execute();
      packets += closed.length;
    }
    return { 'field.packet': packets, 'field.submission': submissions };
  },
};
