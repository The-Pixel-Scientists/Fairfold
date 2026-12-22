// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The passport module's contribution to erasure (ADR 0016, ADR 0084): an
// erased person's name on each side of a share. What the organisation sent,
// and the copy a funder holds and has matched to a person on its own
// records, are fixed otherwise, so the row stays and says what they did
// and nobody's name. Each tenant erases its own: an erasure here never
// reaches the other side of a share.
//
// It runs as the erasure job, after the party module's contribution. The
// worker may write the name and no other column (migration 0554), and the
// database lets it go only for a person party.is_erased() calls erased in
// this tenant. A repeat clears nothing further.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { passportDb, type Tx } from './context.ts';

const tables = ['passport.share_person', 'passport.received_person'] as const;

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

export const passportErasure: ErasureContribution<'passport', Tx> = {
  module: 'passport',
  async erase(tx, subjects) {
    const cleared = { 'passport.share_person': 0, 'passport.received_person': 0 };
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      for (const table of tables) {
        const rows = await passportDb(tx)
          .updateTable(table)
          .set({ name: null })
          .where('person_id', '=', partyId)
          .where('name', 'is not', null)
          .returning('id')
          .execute();
        cleared[table] += rows.length;
      }
    }
    return cleared;
  },
};
