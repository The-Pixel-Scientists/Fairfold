// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where monitoring visits are kept (migration 0057): the visit, its attendees
// and its evidence. A visit's date is read and compared as text. Findings and
// follow-ups are personal, so only the handlers that audit a read of them call
// `readVisit`.

import type { Visit } from '../../contracts/index.ts';
import { assureDb, iso, type AssureDb, type Tx } from '../checklists/context.ts';
import { fileViews } from '../checklists/files.ts';
import { toVersion, versionColumns } from '../checklists/templates.ts';

type FollowUps = Visit['followUps'];

/** A page's size: one more is read, to know whether there is a next page. */
export const PAGE_SIZE = 50;

const summary = (db: AssureDb) =>
  db
    .selectFrom('assure.monitoring_visit as v')
    .select((eb) => [
      'v.id',
      'v.organisation_id',
      'v.application_id',
      eb.cast<string>('v.visited_on', 'text').as('visited_on'),
      'v.planned',
      'v.visit_type',
      'v.follow_ups',
    ]);

/** A page of visits, newest first, after the cursor's date and id, with a count of follow-ups still open. */
export async function visitPage(
  tx: Tx,
  filter: {
    organisationId?: string | undefined;
    applicationId?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
  },
  after: { readonly visitedOn: string; readonly id: string } | null,
) {
  let select = summary(assureDb(tx))
    .orderBy('v.visited_on', 'desc')
    .orderBy('v.id', 'desc')
    .limit(PAGE_SIZE + 1);
  if (filter.organisationId !== undefined) {
    select = select.where('v.organisation_id', '=', filter.organisationId);
  }
  if (filter.applicationId !== undefined) {
    select = select.where('v.application_id', '=', filter.applicationId);
  }
  if (filter.from !== undefined) {
    const from = filter.from;
    select = select.where((eb) => eb('v.visited_on', '>=', eb.cast<string>(eb.val(from), 'date')));
  }
  if (filter.to !== undefined) {
    const to = filter.to;
    select = select.where((eb) => eb('v.visited_on', '<=', eb.cast<string>(eb.val(to), 'date')));
  }
  if (after !== null) {
    const { visitedOn, id } = after;
    select = select.where((eb) => {
      const date = eb.cast<string>(eb.val(visitedOn), 'date');
      return eb.or([
        eb('v.visited_on', '<', date),
        eb.and([eb('v.visited_on', '=', date), eb('v.id', '<', id)]),
      ]);
    });
  }
  const rows = await select.execute();
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return {
    visits: page.map((row) => ({
      id: row.id,
      organisationId: row.organisation_id,
      applicationId: row.application_id,
      visitedOn: row.visited_on,
      planned: row.planned,
      type: row.visit_type as Visit['type'],
      openFollowUps: (row.follow_ups as FollowUps).filter(({ done }) => !done).length,
    })),
    next:
      rows.length > PAGE_SIZE && last !== undefined
        ? { visitedOn: last.visited_on, id: last.id }
        : null,
  };
}

/** How many follow-ups from an application's visits are not done yet. */
export async function openFollowUps(tx: Tx, applicationId: string): Promise<number> {
  const rows = await assureDb(tx)
    .selectFrom('assure.monitoring_visit')
    .select('follow_ups')
    .where('application_id', '=', applicationId)
    .execute();
  return rows
    .flatMap(({ follow_ups: followUps }) => followUps as FollowUps)
    .filter(({ done }) => !done).length;
}

/** A visit as its own tables hold it: the organisation's name is the party module's to give. */
export type StoredVisit = Omit<Visit, 'organisationName' | 'attendees' | 'members'> & {
  readonly goingIds: readonly string[];
};

/** A visit with its attendees and evidence, or null when this tenant has none. */
export async function readVisit(tx: Tx, visitId: string): Promise<StoredVisit | null> {
  const db = assureDb(tx);
  const row = await db
    .selectFrom('assure.monitoring_visit as v')
    .select((eb) => [
      'v.id',
      'v.organisation_id',
      'v.application_id',
      eb.cast<string>('v.visited_on', 'text').as('visited_on'),
      'v.planned',
      'v.visit_type',
      'v.findings',
      'v.follow_ups',
      'v.checklist_version_id',
      'v.checklist_answers',
      'v.created_at',
      'v.updated_at',
    ])
    .where('v.id', '=', visitId)
    .executeTakeFirst();
  if (row === undefined) return null;
  const attendees = await db
    .selectFrom('assure.visit_attendee')
    .select('person_id')
    .where('visit_id', '=', visitId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const evidence = await db
    .selectFrom('assure.visit_evidence')
    .select(['file_id', 'caption', 'item_id'])
    .where('visit_id', '=', visitId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const members = await db
    .selectFrom('assure.visit_member')
    .select('membership_id')
    .where('visit_id', '=', visitId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const version =
    row.checklist_version_id === null
      ? undefined
      : await db
          .selectFrom('assure.checklist_version as v')
          .select(['v.checklist_id', ...versionColumns])
          .where('v.id', '=', row.checklist_version_id)
          .executeTakeFirstOrThrow();
  const names = await fileViews(
    db,
    evidence.map(({ file_id: id }) => id),
  );
  return {
    id: row.id,
    organisationId: row.organisation_id,
    applicationId: row.application_id,
    visitedOn: row.visited_on,
    planned: row.planned,
    type: row.visit_type as Visit['type'],
    attendeePersonIds: attendees.map(({ person_id: id }) => id),
    findings: row.findings,
    followUps: row.follow_ups as FollowUps,
    evidence: evidence.map(({ file_id: fileId, caption, item_id: itemId }) => ({
      fileId,
      caption,
      itemId,
      name: names.get(fileId)?.name ?? null,
    })),
    goingIds: members.map(({ membership_id: id }) => id),
    checklist:
      version === undefined ? null : { id: version.checklist_id, version: toVersion(version) },
    checklistAnswers: row.checklist_answers as Visit['checklistAnswers'],
    recordedAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** A visit's organisation, locked for a change; null when this tenant has no such visit. */
export async function lockVisit(tx: Tx, visitId: string): Promise<string | null> {
  const row = await assureDb(tx)
    .selectFrom('assure.monitoring_visit')
    .select('organisation_id')
    .where('id', '=', visitId)
    .forUpdate()
    .executeTakeFirst();
  return row?.organisation_id ?? null;
}

/** A visit's organisation, day, kind and whether it is still planned, for a list of visits by id. */
export async function visitsByIds(tx: Tx, visitIds: readonly string[]) {
  if (visitIds.length === 0) return [];
  const rows = await summary(assureDb(tx))
    .where('v.id', 'in', [...visitIds])
    .execute();
  return rows.map(toPlanned);
}

const toPlanned = (row: Awaited<ReturnType<ReturnType<typeof summary>['execute']>>[number]) => ({
  id: row.id,
  organisationId: row.organisation_id,
  visitedOn: row.visited_on,
  type: row.visit_type as Visit['type'],
});

/** The visits still planned that a member is going on, soonest first. */
export async function plannedFor(tx: Tx, membershipId: string, limit: number) {
  const rows = await summary(assureDb(tx))
    .where('v.planned', '=', true)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('assure.visit_member as m')
          .select('m.id')
          .whereRef('m.visit_id', '=', 'v.id')
          .where('m.membership_id', '=', membershipId),
      ),
    )
    .orderBy('v.visited_on')
    .orderBy('v.id')
    .limit(limit)
    .execute();
  return rows.map(toPlanned);
}
