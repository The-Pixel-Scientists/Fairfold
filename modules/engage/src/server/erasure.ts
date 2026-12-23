// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The engage module's contribution to erasure (ADR 0016, ADR 0027, ADR
// 0071). It clears the words of every story a party of the merge set is in,
// takes down the published ones and lets their pictures' files go, through
// engage.erase_subject(), the approved function, and changes nothing itself.
// The function refuses until the party is erased in this tenant and answers
// counts by table, never a value. The consent rows stay as the record that
// consent was held. It runs whether or not the tenant has the module on.

import type {
  ErasureContribution,
  ErasureCounts,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Tx } from './context.ts';

export const engageErasure: ErasureContribution<'engage', Tx> = {
  module: 'engage',
  async erase(tx, subjects) {
    const total: Record<string, number> = {};
    for (const { partyId } of subjects) {
      const { counts } = await tx
        .selectNoFrom((eb) =>
          eb.fn<ErasureCounts>('engage.erase_subject', [eb.val(partyId)]).as('counts'),
        )
        .executeTakeFirstOrThrow();
      for (const [table, count] of Object.entries(counts)) {
        total[table] = (total[table] ?? 0) + count;
      }
    }
    return total;
  },
};
