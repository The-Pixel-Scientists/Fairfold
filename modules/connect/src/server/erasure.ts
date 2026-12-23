// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's contribution to erasure (ADR 0016, ADR 0027, ADR 0082). A change
// an agent proposed to an erased party's record is emptied: its name for the
// record, both sets of values, the agent's reason and any note. One still
// waiting is closed too, so nobody can put the details back by making it;
// the erasure's own audit event covers that, so it has none of its own.
// What stays is that a change was proposed, by which agent and when.
//
// It runs as the erasure job, after the party module's contribution. A
// party that party.is_erased() does not call erased in this transaction's
// tenant is skipped. A repeat clears nothing further.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { connectDb, type Tx } from './context.ts';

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

export const connectErasure: ErasureContribution<'connect', Tx> = {
  module: 'connect',
  async erase(tx, subjects) {
    let proposals = 0;
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      const emptied = await connectDb(tx)
        .updateTable('connect.agent_proposal')
        .set((eb) => ({
          label: ERASED,
          agent_reason: ERASED,
          change: '{}',
          was: '{}',
          becomes: '{}',
          note: eb.case().when('note', 'is', null).then(null).else(ERASED).end(),
          state: eb
            .case()
            .when('state', '=', 'waiting')
            .then('withdrawn')
            .else(eb.ref('state'))
            .end(),
        }))
        .where('subject_party_id', '=', partyId)
        .where((eb) => eb.or([eb('agent_reason', '<>', ERASED), eb('label', '<>', ERASED)]))
        .returning('id')
        .execute();
      proposals += emptied.length;
    }
    return { 'connect.agent_proposal': proposals };
  },
};
