// SPDX-License-Identifier: AGPL-3.0-or-later
//
// grants' part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not grants is switched on for the tenant. A person's
// applications, decision emails, message notifications and reminders move to
// the survivor; an organisation's applications and adjustments do. Only the
// party key moves: nothing here changes a status, outcome, amount or send
// record (rule 9), nothing is resent, and the organisation details an
// application was submitted with stay as they were (ADR 0017). Both refusals
// of the contract are checked before anything is written, so a refusal leaves
// nothing changed. The tenant and the deciding member are the transaction's.

import type { DB } from '@pixel-scientists/db/generated/grants';
import type { RepointInput, RepointResult, RepointRow } from '@pixel-scientists/party/contracts';

import {
  grantsRepointConflicts,
  type GrantsRepoint,
  type GrantsRepointTable,
} from '../contracts/index.ts';
import type { Tx } from './programme/tables.ts';

type Tables = Pick<DB, GrantsRepointTable>;

const moved = (table: GrantsRepointTable, ids: readonly { id: string }[]): RepointRow[] =>
  ids.map(({ id }) => ({ table, rowId: id, change: 'repointed' }));

const refused = (conflict: keyof typeof grantsRepointConflicts): RepointResult => ({
  ok: false,
  conflict: grantsRepointConflicts[conflict],
});

async function repointPerson(
  tx: Tx,
  { loserId, survivorId }: RepointInput,
): Promise<RepointResult> {
  const db = tx.$extendTables<Tables>();
  const applications = await db
    .updateTable('grants.application')
    .set({ applicant_person_id: survivorId })
    .where('applicant_person_id', '=', loserId)
    .returning('id')
    .execute();
  const emails = await db
    .updateTable('grants.decision_email')
    .set({ recipient_person_id: survivorId })
    .where('recipient_person_id', '=', loserId)
    .returning('id')
    .execute();
  const notifications = await db
    .updateTable('grants.message_notification')
    .set({ recipient_person_id: survivorId })
    .where('recipient_person_id', '=', loserId)
    .returning('id')
    .execute();
  const reminders = await db
    .updateTable('grants.reminder_email')
    .set({ recipient_person_id: survivorId })
    .where('recipient_person_id', '=', loserId)
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: [
      ...moved('grants.application', applications),
      ...moved('grants.decision_email', emails),
      ...moved('grants.message_notification', notifications),
      ...moved('grants.reminder_email', reminders),
    ],
  };
}

async function repointOrganisation(
  tx: Tx,
  { loserId, survivorId }: RepointInput,
): Promise<RepointResult> {
  const db = tx.$extendTables<Tables>();

  const snapshotted = await db
    .selectFrom('grants.application')
    .select('id')
    .where('organisation_id', '=', loserId)
    .where('organisation_snapshot_id', 'is not', null)
    .limit(1)
    .executeTakeFirst();
  if (snapshotted !== undefined) return refused('submittedApplicationSnapshot');

  const sameRound = await db
    .selectFrom('grants.application as mine')
    .innerJoin('grants.application as theirs', (join) =>
      join.onRef('theirs.round_id', '=', 'mine.round_id'),
    )
    .select('mine.id')
    .where('mine.organisation_id', '=', loserId)
    .where('mine.status', '<>', 'withdrawn')
    .where('theirs.organisation_id', '=', survivorId)
    .where('theirs.status', '<>', 'withdrawn')
    .limit(1)
    .executeTakeFirst();
  if (sameRound !== undefined) return refused('liveApplicationInRound');

  // An extension names its application with the organisation, so the two
  // move in one statement, whose end the foreign key is checked at.
  const adjustments = await db
    .selectFrom('grants.adjustment')
    .select('id')
    .where('organisation_id', '=', loserId)
    .orderBy('id')
    .forUpdate()
    .execute();
  const applications = await db
    .with('moved_adjustments', (qb) =>
      qb
        .updateTable('grants.adjustment')
        .set({ organisation_id: survivorId })
        .where('organisation_id', '=', loserId)
        .returning('id'),
    )
    .updateTable('grants.application')
    .set({ organisation_id: survivorId })
    .where('organisation_id', '=', loserId)
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: [
      ...moved('grants.application', applications),
      ...moved('grants.adjustment', adjustments),
    ],
  };
}

/** grants' entry in the registry the merge executor runs. An unmerge is not built, so a restore always refuses. */
export const grantsRepoint: GrantsRepoint<Tx> = {
  module: 'grants',
  repoint: (tx, input) =>
    input.kind === 'person' ? repointPerson(tx, input) : repointOrganisation(tx, input),
  restore: () => Promise.resolve({ ok: false, conflict: 'module_refused' }),
};
