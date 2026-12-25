// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The governance module's contribution to erasure (ADR 0016, ADR 0027):
// what an erased person declared. Each of their interests has its nature
// and summary overwritten with 'erased'. Their seats and votes hold ids, a
// role, dates and a choice, and stay as the record of how the board was
// made up and decided; with the party erased, they name nobody. Their
// access to the trustees' pages ends, which removes an address an unanswered
// invitation was sent to (migration 0417). What they wrote about a proposal
// becomes 'erased', and how they answered it stays as their votes do
// (migration 0471).
//
// It runs as the erasure job, after the party module's contribution. The
// worker holds the right to write those columns and no other (migrations
// 0164, 0417 and 0471), and the database refuses any other change to an erased
// person's entry. A party that party.is_erased() does not call erased in
// this transaction's tenant is skipped, so nothing is cleared early and
// nothing of another tenant is touched. It runs whether or not the tenant
// has the module switched on, and a repeat clears nothing further.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { governanceDb, type Tx } from './context.ts';

const ERASED = 'erased';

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

export const governanceErasure: ErasureContribution<'governance', Tx> = {
  module: 'governance',
  async erase(tx, subjects) {
    let cleared = 0;
    let ended = 0;
    let comments = 0;
    let onMeetings = 0;
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      const rows = await governanceDb(tx)
        .updateTable('governance.declared_interest')
        .set({ nature: ERASED, summary: ERASED })
        .where('person_id', '=', partyId)
        .where((eb) => eb.or([eb('nature', '<>', ERASED), eb('summary', '<>', ERASED)]))
        .returning('id')
        .execute();
      cleared += rows.length;
      const access = await governanceDb(tx)
        .updateTable('governance.trustee_access')
        .set({ status: 'ended' })
        .where('person_id', '=', partyId)
        .where('status', '<>', 'ended')
        .returning('id')
        .execute();
      ended += access.length;
      const said = await governanceDb(tx)
        .updateTable('governance.proposal_comment')
        .set({ body: ERASED })
        .where('person_id', '=', partyId)
        .where('body', '<>', ERASED)
        .returning('id')
        .execute();
      comments += said.length;
      const asked = await governanceDb(tx)
        .updateTable('governance.meeting_comment')
        .set({ body: ERASED })
        .where('person_id', '=', partyId)
        .where('body', '<>', ERASED)
        .returning('id')
        .execute();
      onMeetings += asked.length;
    }
    return {
      'governance.declared_interest': cleared,
      'governance.trustee_access': ended,
      'governance.proposal_comment': comments,
      'governance.meeting_comment': onMeetings,
    };
  },
};
