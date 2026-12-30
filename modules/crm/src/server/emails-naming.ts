// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The kept emails somebody is in without a link to them (ADR 0110). An email
// is linked to the people in the records when it is kept, so one kept before
// they were added has only their address. Subject access and erasure look for
// it as the sender, a recipient, or somebody copied in.

import type { Tx } from './context.ts';

type Tables = {
  'crm.logged_email': {
    id: string;
    from_address: string;
    to_addresses: string[];
    cc_addresses: string[];
  };
  'crm.logged_email_party': { email_id: string; party_id: string };
};

type Role = 'from' | 'to' | 'cc';

/** Those from, to or copied to `address`, in lower case, and not linked to the party, with how it is in each. */
export async function emailsNaming(
  tx: Tx,
  partyId: string,
  address: string,
): Promise<readonly { readonly id: string; readonly role: Role }[]> {
  return tx
    .$extendTables<Tables>()
    .selectFrom('crm.logged_email as e')
    .select((eb) => [
      'e.id',
      eb
        .case()
        .when('e.from_address', '=', address)
        .then(eb.val<Role>('from'))
        .when(eb.val(address), '=', eb.fn.any('e.to_addresses'))
        .then(eb.val<Role>('to'))
        .else(eb.val<Role>('cc'))
        .end()
        .as('role'),
    ])
    .where((eb) =>
      eb.or([
        eb('e.from_address', '=', address),
        eb(eb.val(address), '=', eb.fn.any('e.to_addresses')),
        eb(eb.val(address), '=', eb.fn.any('e.cc_addresses')),
      ]),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('crm.logged_email_party as p')
            .select('p.email_id')
            .whereRef('p.email_id', '=', 'e.id')
            .where('p.party_id', '=', partyId),
        ),
      ),
    )
    .orderBy('e.id')
    .execute();
}
