// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The emails kept in conversations that are from somebody without a link to
// them (ADR 0110): kept before they were in the records, under whoever else
// it was filed. All a conversation keeps of an email's addresses is the
// sender's. Subject access and erasure look for it.

import type { Tx } from '../programme/tables.ts';
import { messageDb } from './tables.ts';

/** Those from `address`, in lower case, that are neither filed under the person nor linked to them. */
export async function emailsFrom(tx: Tx, personId: string, address: string): Promise<string[]> {
  const rows = await messageDb(tx)
    .selectFrom('grants.message_email as e')
    .select('e.id')
    .where('e.from_address', '=', address)
    .where('e.person_id', '<>', personId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('grants.message_email_party as p')
            .select('p.id')
            .whereRef('p.email_id', '=', 'e.id')
            .where('p.person_id', '=', personId),
        ),
      ),
    )
    .orderBy('e.id')
    .execute();
  return rows.map(({ id }) => id);
}
