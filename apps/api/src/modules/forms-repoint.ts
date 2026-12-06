// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms module's part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not forms is switched on for the tenant. The
// responses a signed-in loser made now name the survivor, and nothing else
// about a response changes: its answers, status, pinned version and times
// stay. A person has one draft of a form, so a draft the survivor already has
// a draft of the same form for stays on the loser, which erasure and subject
// access still reach through the merge set. An anonymous response holds no
// party, and only a person makes a response, so an organisation merge moves
// nothing. The tenant is the transaction's.

import type { Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/forms';
import { restoreIds, restoreResult, type RepointParty } from '@pixel-scientists/party/contracts';

type Tx = Transaction<unknown>;

export const formsRepoint: RepointParty<Tx> = {
  module: 'forms',
  async repoint(tx, { loserId, survivorId, kind }) {
    if (kind !== 'person') return { ok: true, rows: [] };
    const responses = await tx
      .$extendTables<Pick<DB, 'forms.response'>>()
      .updateTable('forms.response')
      .set({ respondent_person_id: survivorId })
      .where('respondent_person_id', '=', loserId)
      .where((eb) =>
        eb.not(
          eb.and([
            eb('status', '=', 'draft'),
            eb.exists(
              eb
                .selectFrom('forms.response as kept')
                .select('kept.id')
                .whereRef('kept.form_id', '=', 'forms.response.form_id')
                .where('kept.respondent_person_id', '=', survivorId)
                .where('kept.status', '=', 'draft'),
            ),
          ]),
        ),
      )
      .returning('id')
      .execute();
    return {
      ok: true,
      rows: responses.map(({ id }) => ({
        table: 'forms.response',
        rowId: id,
        change: 'repointed' as const,
      })),
    };
  },
  /** An unmerge moves the responses back. */
  async restore(tx, { loserId, survivorId, rows }) {
    const ids = restoreIds(rows, ['forms.response']);
    if (ids === null) return { ok: false, conflict: 'module_refused' };
    const back = await tx
      .$extendTables<Pick<DB, 'forms.response'>>()
      .updateTable('forms.response')
      .set({ respondent_person_id: loserId })
      .where('id', 'in', ids['forms.response'])
      .where('respondent_person_id', '=', survivorId)
      .returning('id')
      .execute();
    return restoreResult(rows, back.length);
  },
};
