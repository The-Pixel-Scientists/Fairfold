// SPDX-License-Identifier: AGPL-3.0-or-later
//
// grants' part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not grants is switched on for the tenant. A person's
// applications, decision emails, message notifications and reminders move to
// the survivor; an organisation's applications, adjustments and round
// invitations (migration 0287), linked documents and historic files
// (migration 0289) do, as do the individuals' applications it hosts
// (migration 0290); either's places as a partner (migration
// 0283) move too, and a person's places as a colleague on an application
// (migration 0381), unless both people work on one application. A
// fellowship's host and the people who support its fellow move (migration
// 0403), and so do a person's conversations with the funder, their reply
// addresses, what they emailed (migration 0491) and their links to the other
// emails they are in (migration 0586). A person's signatures on
// grant agreements move (migration 0540), unless both people signed the same
// one, which would leave it a signature short. Only the party key moves: nothing here changes a status, outcome, amount or send
// record (rule 9), nothing is resent, and the organisation details an
// application was submitted with stay as they were (ADR 0017). Both refusals
// of the contract are checked before anything is written, so a refusal leaves
// nothing changed. An unmerge moves back exactly the rows the merge moved,
// or refuses when one has changed since. The tenant and the deciding member
// are the transaction's.

import type { DB } from '@pixel-scientists/db/generated/grants';
import {
  restoreIds,
  restoreResult,
  type RepointInput,
  type RepointResult,
  type RepointRow,
  type RestoreInput,
} from '@pixel-scientists/party/contracts';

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

/**
 * Whether both people work on one application, each as its applicant or a
 * colleague who has not left, so a merge would put one person on it twice.
 */
async function bothOnOneApplication(tx: Tx, loserId: string, survivorId: string) {
  const db = tx.$extendTables<Tables>();
  const working = (personId: string) =>
    db
      .selectFrom('grants.application')
      .select('id as application_id')
      .where('applicant_person_id', '=', personId)
      .unionAll(
        db
          .selectFrom('grants.application_colleague')
          .select('application_id')
          .where('person_id', '=', personId)
          .where('ending', 'is', null),
      );
  const loser = await working(loserId).execute();
  if (loser.length === 0) return false;
  const survivor = new Set((await working(survivorId).execute()).map((row) => row.application_id));
  return loser.some((row) => survivor.has(row.application_id));
}

/** Whether both people have signed one agreement, which a merge would leave a signature short. */
async function bothSignedOneAgreement(tx: Tx, loserId: string, survivorId: string) {
  const row = await tx
    .$extendTables<Tables>()
    .selectFrom('grants.agreement_signature as mine')
    .innerJoin('grants.agreement_signature as theirs', (join) =>
      join
        .onRef('theirs.agreement_id', '=', 'mine.agreement_id')
        .onRef('theirs.offer', '=', 'mine.offer'),
    )
    .select('mine.id')
    .where('mine.person_id', '=', loserId)
    .where('theirs.person_id', '=', survivorId)
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

async function repointPerson(
  tx: Tx,
  { loserId, survivorId }: RepointInput,
): Promise<RepointResult> {
  const db = tx.$extendTables<Tables>();
  if (
    (await bothOnOneApplication(tx, loserId, survivorId)) ||
    (await bothSignedOneAgreement(tx, loserId, survivorId))
  ) {
    return refused('bothOnOneApplication');
  }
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
  const partners = await db
    .updateTable('grants.application_partner')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  const colleagues = await db
    .updateTable('grants.application_colleague')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  const supporting = await db
    .updateTable('grants.fellowship_person')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  const conversations = await db
    .updateTable('grants.application_message')
    .set({ audience_person_id: survivorId })
    .where('audience_person_id', '=', loserId)
    .returning('id')
    .execute();
  const addresses = await db
    .updateTable('grants.message_address')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  const replies = await db
    .updateTable('grants.message_email')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  // The survivor may be in the same email, and is linked to it once.
  const named = await db
    .updateTable('grants.message_email_party')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('grants.message_email_party as kept')
            .select('kept.id')
            .where('kept.person_id', '=', survivorId)
            .whereRef('kept.email_id', '=', 'grants.message_email_party.email_id'),
        ),
      ),
    )
    .returning('id')
    .execute();
  const signatures = await db
    .updateTable('grants.agreement_signature')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: [
      ...moved('grants.application', applications),
      ...moved('grants.decision_email', emails),
      ...moved('grants.message_notification', notifications),
      ...moved('grants.reminder_email', reminders),
      ...moved('grants.application_partner', partners),
      ...moved('grants.application_colleague', colleagues),
      ...moved('grants.fellowship_person', supporting),
      ...moved('grants.application_message', conversations),
      ...moved('grants.message_address', addresses),
      ...moved('grants.message_email', replies),
      ...moved('grants.message_email_party', named),
      ...moved('grants.agreement_signature', signatures),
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
  const partners = await db
    .updateTable('grants.application_partner')
    .set({ organisation_id: survivorId })
    .where('organisation_id', '=', loserId)
    .returning('id')
    .execute();
  const invitations = await db
    .updateTable('grants.round_invitation')
    .set({ organisation_id: survivorId })
    .where('organisation_id', '=', loserId)
    .returning('id')
    .execute();
  const links = await db
    .updateTable('grants.document_link')
    .set({ organisation_id: survivorId })
    .where('organisation_id', '=', loserId)
    .returning('id')
    .execute();
  const historic = await db
    .updateTable('grants.historic_file')
    .set({ organisation_id: survivorId })
    .where('organisation_id', '=', loserId)
    .returning('id')
    .execute();
  // An individual's application names the organisation hosting the work (#209).
  const hosted = await db
    .updateTable('grants.application')
    .set({ host_organisation_id: survivorId })
    .where('host_organisation_id', '=', loserId)
    .returning('id')
    .execute();
  const fellowships = await db
    .updateTable('grants.fellowship')
    .set({ host_organisation_id: survivorId })
    .where('host_organisation_id', '=', loserId)
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: [
      ...moved('grants.application', [...applications, ...hosted]),
      ...moved('grants.adjustment', adjustments),
      ...moved('grants.application_partner', partners),
      ...moved('grants.round_invitation', invitations),
      ...moved('grants.document_link', links),
      ...moved('grants.historic_file', historic),
      ...moved('grants.fellowship', fellowships),
    ],
  };
}

async function restorePerson(
  tx: Tx,
  { loserId, survivorId, rows }: RestoreInput,
): Promise<RepointResult> {
  const ids = restoreIds(rows, [
    'grants.application',
    'grants.decision_email',
    'grants.message_notification',
    'grants.reminder_email',
    'grants.application_partner',
    'grants.application_colleague',
    'grants.fellowship_person',
    'grants.application_message',
    'grants.message_address',
    'grants.message_email',
    'grants.message_email_party',
    'grants.agreement_signature',
  ] as const);
  if (ids === null) return { ok: false, conflict: 'module_refused' };
  const db = tx.$extendTables<Tables>();
  // SQL has no empty `in ()`: a party's id is never a row's, so it matches nothing.
  const some = (list: readonly string[]) => (list.length > 0 ? list : [survivorId]);
  const applications = await db
    .updateTable('grants.application')
    .set({ applicant_person_id: loserId })
    .where('id', 'in', some(ids['grants.application']))
    .where('applicant_person_id', '=', survivorId)
    .returning('id')
    .execute();
  const emails = await db
    .updateTable('grants.decision_email')
    .set({ recipient_person_id: loserId })
    .where('id', 'in', some(ids['grants.decision_email']))
    .where('recipient_person_id', '=', survivorId)
    .returning('id')
    .execute();
  const notifications = await db
    .updateTable('grants.message_notification')
    .set({ recipient_person_id: loserId })
    .where('id', 'in', some(ids['grants.message_notification']))
    .where('recipient_person_id', '=', survivorId)
    .returning('id')
    .execute();
  const reminders = await db
    .updateTable('grants.reminder_email')
    .set({ recipient_person_id: loserId })
    .where('id', 'in', some(ids['grants.reminder_email']))
    .where('recipient_person_id', '=', survivorId)
    .returning('id')
    .execute();
  const partners = await db
    .updateTable('grants.application_partner')
    .set({ person_id: loserId })
    .where('id', 'in', some(ids['grants.application_partner']))
    .where('person_id', '=', survivorId)
    .returning('id')
    .execute();
  const colleagues = await db
    .updateTable('grants.application_colleague')
    .set({ person_id: loserId })
    .where('id', 'in', some(ids['grants.application_colleague']))
    .where('person_id', '=', survivorId)
    .returning('id')
    .execute();
  const supporting = await db
    .updateTable('grants.fellowship_person')
    .set({ person_id: loserId })
    .where('id', 'in', some(ids['grants.fellowship_person']))
    .where('person_id', '=', survivorId)
    .returning('id')
    .execute();
  const conversations = await db
    .updateTable('grants.application_message')
    .set({ audience_person_id: loserId })
    .where('id', 'in', some(ids['grants.application_message']))
    .where('audience_person_id', '=', survivorId)
    .returning('id')
    .execute();
  const addresses = await db
    .updateTable('grants.message_address')
    .set({ person_id: loserId })
    .where('id', 'in', some(ids['grants.message_address']))
    .where('person_id', '=', survivorId)
    .returning('id')
    .execute();
  const replies = await db
    .updateTable('grants.message_email')
    .set({ person_id: loserId })
    .where('id', 'in', some(ids['grants.message_email']))
    .where('person_id', '=', survivorId)
    .returning('id')
    .execute();
  const named = await db
    .updateTable('grants.message_email_party')
    .set({ person_id: loserId })
    .where('id', 'in', some(ids['grants.message_email_party']))
    .where('person_id', '=', survivorId)
    .returning('id')
    .execute();
  const signatures = await db
    .updateTable('grants.agreement_signature')
    .set({ person_id: loserId })
    .where('id', 'in', some(ids['grants.agreement_signature']))
    .where('person_id', '=', survivorId)
    .returning('id')
    .execute();
  return restoreResult(
    rows,
    applications.length +
      emails.length +
      notifications.length +
      reminders.length +
      partners.length +
      colleagues.length +
      supporting.length +
      conversations.length +
      addresses.length +
      replies.length +
      named.length +
      signatures.length,
  );
}

/**
 * An organisation's applications go back with their adjustments, in one
 * statement as they moved. An application submitted on the survivor since
 * holds the survivor's snapshot, and an extension granted since names the
 * survivor, so either refuses.
 */
async function restoreOrganisation(
  tx: Tx,
  { loserId, survivorId, rows }: RestoreInput,
): Promise<RepointResult> {
  const ids = restoreIds(rows, [
    'grants.application',
    'grants.adjustment',
    'grants.application_partner',
    'grants.round_invitation',
    'grants.document_link',
    'grants.historic_file',
    'grants.fellowship',
  ] as const);
  if (ids === null) return { ok: false, conflict: 'module_refused' };
  const db = tx.$extendTables<Tables>();
  // A party's id is never a partner's: an empty list matches nothing.
  const partnerIds = ids['grants.application_partner'];
  const partners = await db
    .updateTable('grants.application_partner')
    .set({ organisation_id: loserId })
    .where('id', 'in', partnerIds.length > 0 ? partnerIds : [survivorId])
    .where('organisation_id', '=', survivorId)
    .returning('id')
    .execute();
  if (partners.length !== partnerIds.length) return { ok: false, conflict: 'rows_changed' };
  const invitationIds = ids['grants.round_invitation'];
  const invitations = await db
    .updateTable('grants.round_invitation')
    .set({ organisation_id: loserId })
    .where('id', 'in', invitationIds.length > 0 ? invitationIds : [survivorId])
    .where('organisation_id', '=', survivorId)
    .returning('id')
    .execute();
  if (invitations.length !== invitationIds.length) return { ok: false, conflict: 'rows_changed' };
  const linkIds = ids['grants.document_link'];
  const links = await db
    .updateTable('grants.document_link')
    .set({ organisation_id: loserId })
    .where('id', 'in', linkIds.length > 0 ? linkIds : [survivorId])
    .where('organisation_id', '=', survivorId)
    .returning('id')
    .execute();
  if (links.length !== linkIds.length) return { ok: false, conflict: 'rows_changed' };
  const historicIds = ids['grants.historic_file'];
  const historic = await db
    .updateTable('grants.historic_file')
    .set({ organisation_id: loserId })
    .where('id', 'in', historicIds.length > 0 ? historicIds : [survivorId])
    .where('organisation_id', '=', survivorId)
    .returning('id')
    .execute();
  if (historic.length !== historicIds.length) return { ok: false, conflict: 'rows_changed' };
  const fellowshipIds = ids['grants.fellowship'];
  const fellowships = await db
    .updateTable('grants.fellowship')
    .set({ host_organisation_id: loserId })
    .where('id', 'in', fellowshipIds.length > 0 ? fellowshipIds : [survivorId])
    .where('host_organisation_id', '=', survivorId)
    .returning('id')
    .execute();
  if (fellowships.length !== fellowshipIds.length) return { ok: false, conflict: 'rows_changed' };
  // The individuals' applications the organisation hosted (#209) go back on their own.
  const movedApplications = ids['grants.application'];
  const hostedIds =
    movedApplications.length === 0
      ? []
      : (
          await db
            .selectFrom('grants.application')
            .select('id')
            .where('id', 'in', movedApplications)
            .where('applicant_kind', '=', 'individual')
            .execute()
        ).map(({ id }) => id);
  const hosted =
    hostedIds.length === 0
      ? []
      : await db
          .updateTable('grants.application')
          .set({ host_organisation_id: loserId })
          .where('id', 'in', hostedIds)
          .where('host_organisation_id', '=', survivorId)
          .returning('id')
          .execute();
  if (hosted.length !== hostedIds.length) return { ok: false, conflict: 'rows_changed' };
  const putBack =
    partners.length +
    invitations.length +
    links.length +
    historic.length +
    fellowships.length +
    hosted.length;
  const hostedSet = new Set(hostedIds);
  const applications = movedApplications.filter((id) => !hostedSet.has(id));
  const adjustments = ids['grants.adjustment'];
  const found =
    applications.length === 0
      ? []
      : await db
          .selectFrom('grants.application')
          .select(['id', 'organisation_snapshot_id'])
          .where('id', 'in', applications)
          .where('organisation_id', '=', survivorId)
          .forUpdate()
          .execute();
  if (found.length !== applications.length || found.some((row) => row.organisation_snapshot_id)) {
    return { ok: false, conflict: 'rows_changed' };
  }
  const held = await db
    .selectFrom('grants.adjustment')
    .select('id')
    .where('organisation_id', '=', survivorId)
    .where((eb) =>
      eb.or([
        ...(adjustments.length > 0 ? [eb('id', 'in', adjustments)] : []),
        ...(applications.length > 0 ? [eb('application_id', 'in', applications)] : []),
      ]),
    )
    .forUpdate()
    .execute();
  const recorded = new Set(adjustments);
  if (held.length !== adjustments.length || held.some(({ id }) => !recorded.has(id))) {
    return { ok: false, conflict: 'rows_changed' };
  }
  if (applications.length === 0) {
    const back = await db
      .updateTable('grants.adjustment')
      .set({ organisation_id: loserId })
      // A party's id is never an adjustment's: an empty list matches nothing.
      .where('id', 'in', adjustments.length > 0 ? adjustments : [survivorId])
      .returning('id')
      .execute();
    return restoreResult(rows, back.length + putBack);
  }
  const back = await db
    .with('moved_adjustments', (qb) =>
      qb
        .updateTable('grants.adjustment')
        .set({ organisation_id: loserId })
        // A party's id is never an adjustment's: an empty list matches nothing.
        .where('id', 'in', adjustments.length > 0 ? adjustments : [survivorId])
        .where('organisation_id', '=', survivorId)
        .returning('id'),
    )
    .updateTable('grants.application')
    .set({ organisation_id: loserId })
    .where('id', 'in', applications)
    .returning('id')
    .execute();
  return restoreResult(rows, back.length + adjustments.length + putBack);
}

/** grants' entry in the registry the merge executor runs. */
export const grantsRepoint: GrantsRepoint<Tx> = {
  module: 'grants',
  repoint: (tx, input) =>
    input.kind === 'person' ? repointPerson(tx, input) : repointOrganisation(tx, input),
  restore: (tx, input) =>
    input.kind === 'person' ? restorePerson(tx, input) : restoreOrganisation(tx, input),
};
