// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member who answers an ask to change the grant, or accepts or sends back a
// progress report, has read the message it came in: both screens show them
// its words. So the conversation stops counting as new on the list of
// messages waiting (waiting.ts), as it would had they opened it. A read time
// is the database's own clock and never earlier, so a conversation with
// another message from the applicant's side that nobody has opened is left
// as it is, and stays on the list until somebody opens it.

import type { NotesPlatform } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import { messageDb } from './tables.ts';

export async function readByDealingWith(
  tx: Tx,
  notes: Pick<NotesPlatform, 'markRead'>,
  messageId: string,
): Promise<void> {
  const only = await messageDb(tx)
    .selectFrom('app.message as m')
    .innerJoin('app.message_thread as t', 't.id', 'm.thread_id')
    .select('m.thread_id')
    .where('m.id', '=', messageId)
    .where('m.side', '=', 'applicant')
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('app.message as other')
            .select('other.id')
            .whereRef('other.thread_id', '=', 'm.thread_id')
            .whereRef('other.id', '<>', 'm.id')
            .where('other.side', '=', 'applicant')
            .where((unopened) =>
              unopened.or([
                unopened('t.staff_read_at', 'is', null),
                unopened('other.created_at', '>', unopened.ref('t.staff_read_at')),
              ]),
            ),
        ),
      ),
    )
    .executeTakeFirst();
  if (only !== undefined) await notes.markRead(tx, only.thread_id, 'staff');
}
