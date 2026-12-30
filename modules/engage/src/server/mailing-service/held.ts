// SPDX-License-Identifier: AGPL-3.0-or-later
//
// People taken out at the mailing service who may have unsubscribed there
// first (ADR 0131). Mailchimp says when somebody clicked its own
// unsubscribe link, and not when staff or another tool unsubscribed them,
// and once a contact is archived or deleted nothing says that they had. So
// their consent stands, because nobody knows that it ended, and no mailing
// from here goes to them either: until they agree again, or are found
// subscribed there again.

import { engageDb, type Tx } from '../context.ts';
import { LINK, PERSON } from './rows.ts';

/** Why a mailing left them out, as a code the console has words for. */
export const HELD = 'taken_out_there';

/** What is recorded of somebody taken out there who may have unsubscribed first. */
const UNSURE: readonly (string | null)[] = ['archived', 'gone'];

/** When each of them last agreed to the purpose, for those who agree to it now. */
export type AgreedAt = (
  tx: Tx,
  personIds: readonly string[],
  purpose: string,
) => Promise<ReadonlyMap<string, Date>>;

/** Whether a row says that they may have unsubscribed there, and they have not agreed again since. */
export const isHeld = (
  row: { readonly state: string; readonly code: string | null; readonly checked_at: Date | null },
  agreed: Date | undefined,
): boolean =>
  row.state === 'away' &&
  UNSURE.includes(row.code) &&
  (agreed === undefined || row.checked_at === null || agreed <= row.checked_at);

/**
 * Those of these people who agree to the purpose and are held back from a
 * mailing about it. The newest link that says how they stand is gone by, so
 * a link that has ended still counts, and one made since that found them
 * subscribed lets them through.
 */
export async function heldBack(
  tx: Tx,
  agreedAt: AgreedAt,
  personIds: readonly string[],
  purpose: string,
): Promise<ReadonlySet<string>> {
  const held = new Set<string>();
  for (let start = 0; start < personIds.length; start += 1000) {
    const rows = await engageDb(tx)
      .selectFrom(`${PERSON} as person`)
      .innerJoin(`${LINK} as link`, 'link.id', 'person.link_id')
      .select(['person.person_id', 'person.state', 'person.code', 'person.checked_at', 'link.id'])
      .where('person.person_id', 'in', personIds.slice(start, start + 1000))
      .where('person.state', 'in', ['away', 'sent'])
      .where('link.purpose', '=', purpose)
      .orderBy('link.created_at', 'desc')
      .orderBy('link.id')
      .execute();
    const agreed = await agreedAt(tx, [...new Set(rows.map((row) => row.person_id))], purpose);
    const newest = new Map<string, string>();
    for (const row of rows) {
      const link = newest.get(row.person_id) ?? row.id;
      newest.set(row.person_id, link);
      const at = agreed.get(row.person_id);
      if (link === row.id && at !== undefined && isHeld(row, at)) held.add(row.person_id);
    }
  }
  return held;
}
