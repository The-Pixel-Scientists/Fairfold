// SPDX-License-Identifier: AGPL-3.0-or-later
//
// finder's part of erasing a person (architecture rule 5). Somebody at a
// funder is one row that names them in the shared record, so erasing them
// takes the row away. What the organisation wrote to the funder stays: it is
// about the organisation's own work.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { finderDb, type Tx } from './context.ts';

export const finderErasure: ErasureContribution<'finder', Tx> = {
  module: 'finder',
  async erase(tx, subjects) {
    const ids = subjects.map(({ partyId }) => partyId);
    if (ids.length === 0) return { 'finder.funder_contact': 0 };
    const rows = await finderDb(tx)
      .deleteFrom('finder.funder_contact')
      .where('person_id', 'in', ids)
      .where((eb) =>
        eb.fn<boolean>('party.is_erased', [
          eb.fn<string>('app.current_tenant_id', []),
          eb.ref('person_id'),
        ]),
      )
      .returning('id')
      .execute();
    return { 'finder.funder_contact': rows.length };
  },
};
