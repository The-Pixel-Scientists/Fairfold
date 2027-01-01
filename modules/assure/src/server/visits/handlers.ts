// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The monitoring visit routes' handlers. A visit belongs to an organisation of
// the tenant, and to one of its submitted applications or none. Attendees are
// people of the tenant and evidence is files linked through the file service
// (ADR 0030), which the database links and releases. Findings may name people,
// so reading a visit is a sensitive read, audited with the organisation as the
// subject; recording and changing one are audited by id and code, never
// findings. A replay of a recording answers as the first answer did.

import type { AuditChanges } from '@pixel-scientists/db';
import { idSchema } from '@pixel-scientists/domain';
import { formatDay, LANGUAGE } from '@pixel-scientists/domain/platform';
import {
  organisationName,
  organisationSummaries,
  peopleByIds,
} from '@pixel-scientists/party/server';

import {
  visitInputSchema,
  visitQuerySchema,
  visitUpdateSchema,
  type Visitor,
  type VisitUpdate,
} from '../../contracts/index.ts';
import {
  assureDb,
  isMissingReference,
  isRefusedByRule,
  type Args,
  type AssureDb,
  type ChecklistContext,
  type ChecklistDependencies,
  type Tx,
} from '../checklists/context.ts';
import { FILES_NOT_READY, filesReady } from '../checklists/files.ts';
import { answersInWords } from '../checklists/items.ts';
import { currentVersions, toVersion } from '../checklists/templates.ts';
import { lockVisit, readVisit, visitPage, type StoredVisit } from './store.ts';

/** What the platform tells the visit handlers about staff (ADR 0016). */
export interface VisitDependencies extends ChecklistDependencies {
  /** Members' names by membership id, null for one with none on record. */
  readonly memberNames: (
    tx: Tx,
    membershipIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  /** The active members who may record visits. */
  readonly visitors: (tx: Tx) => Promise<readonly string[]>;
}

const CHOOSE_MEMBERS = 'Choose staff who may record visits.';
const CHOOSE_CHECKLIST = 'Choose a checklist from the list that is not archived.';
const CHECK_ANSWERS = 'Check the checklist answers and try again.';
const CHECK_VISIT = 'Check the visit and try again.';
const BAD_PAGE = 'That page link is not valid. Start again from the first page.';
/** What a visit shows for an organisation the party module no longer names. */
const NO_NAME = 'Organisation with no name on record';
const ERASED = "This organisation has been erased, so its visits can't be changed.";

const followUpsInWords = (followUps: StoredVisit['followUps']) =>
  followUps
    .map(({ action, dueOn, done }) =>
      [
        action,
        ...(dueOn === null ? [] : [`due ${formatDay(dueOn)}`]),
        done ? 'done' : 'not done',
      ].join(', '),
    )
    .join('\n');

/** What a change to a visit touched, and what its words said before (ADR 0141). */
function whatChanged(before: StoredVisit, after: StoredVisit) {
  const answers = ({ checklist, checklistAnswers }: StoredVisit) =>
    checklist === null
      ? ''
      : answersInWords(checklist.version.items, checklistAnswers, new Map<string, string>());
  const facts = (visit: StoredVisit) => ({
    'assure.monitoring_visit.visited_on': visit.visitedOn,
    'assure.monitoring_visit.visit_type': visit.type,
    'assure.monitoring_visit.planned': visit.planned,
    'assure.visit_member.membership_id': [...visit.goingIds].sort(),
  });
  const words = (visit: StoredVisit) => ({
    'assure.monitoring_visit.findings': visit.findings,
    'assure.monitoring_visit.follow_ups': followUpsInWords(visit.followUps),
    'assure.monitoring_visit.checklist_answers': answers(visit),
    'assure.visit_evidence.caption': visit.evidence.map(({ caption }) => caption).join('\n'),
  });
  const now: Record<string, unknown> = { ...facts(after), ...words(after) };
  const differ = <T>(entries: Record<string, T>) =>
    Object.entries(entries).filter(([field, was]) => String(was) !== String(now[field]));
  const said = differ(words(before));
  return {
    changes: Object.fromEntries([
      ...differ<unknown>(facts(before)).map(([field, was]) => [
        field,
        { before: was, after: now[field] },
      ]),
      ...said.map(([field]) => [field, {}]),
    ]) as AuditChanges,
    earlier: Object.fromEntries(said),
  };
}

const encodeCursor = (visitedOn: string, id: string): string =>
  Buffer.from(`${visitedOn}|${id}`).toString('base64url');

function decodeCursor(cursor: string): { visitedOn: string; id: string } | null {
  const [visitedOn, id, ...rest] = Buffer.from(cursor, 'base64url').toString().split('|');
  return rest.length === 0 &&
    visitedOn !== undefined &&
    /^\d{4}-\d{2}-\d{2}$/.test(visitedOn) &&
    idSchema.safeParse(id).success
    ? { visitedOn, id: id as string }
    : null;
}

export function visitHandlers(deps: VisitDependencies) {
  const idOrNotFound = (value: unknown): string => {
    const parsed = idSchema.safeParse(value);
    if (!parsed.success) throw deps.notFound();
    return parsed.data;
  };

  const found = async (tx: Tx, visitId: string) => {
    const visit = await readVisit(tx, visitId);
    if (visit === null) throw deps.notFound();
    const people = await peopleByIds(tx, visit.attendeePersonIds);
    const { goingIds, ...stored } = visit;
    const staff = await deps.memberNames(tx, goingIds);
    return {
      ...stored,
      members: goingIds.map((membershipId) => ({
        membershipId,
        name: staff.get(membershipId) ?? null,
      })),
      organisationName: (await organisationName(tx, visit.organisationId)) ?? NO_NAME,
      attendees: visit.attendeePersonIds.map((id) => {
        const person = people.get(id);
        return { id, name: person?.name ?? null };
      }),
    };
  };

  /** Turns the failures a request can foresee but not rule out into plain refusals. */
  async function guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isMissingReference(error)) throw deps.refuse(400, CHECK_VISIT);
      if (isRefusedByRule(error)) throw deps.refuse(409, ERASED);
      throw error;
    }
  }

  /** Makes the staff going on a visit match `wanted`. Only an addition must be someone who may record visits. */
  async function settleMembers(tx: Tx, visitId: string, wanted: readonly string[]): Promise<void> {
    const db = assureDb(tx);
    const held = (
      await db
        .selectFrom('assure.visit_member')
        .select('membership_id')
        .where('visit_id', '=', visitId)
        .execute()
    ).map(({ membership_id: id }) => id);
    const gone = held.filter((id) => !wanted.includes(id));
    if (gone.length > 0) {
      await db
        .deleteFrom('assure.visit_member')
        .where('visit_id', '=', visitId)
        .where('membership_id', 'in', gone)
        .execute();
    }
    const arriving = wanted.filter((id) => !held.includes(id));
    if (arriving.length === 0) return;
    const may = new Set(await deps.visitors(tx));
    if (!arriving.every((id) => may.has(id))) throw deps.refuse(400, CHOOSE_MEMBERS);
    await db
      .insertInto('assure.visit_member')
      .values((eb) =>
        arriving.map((membershipId) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          visit_id: visitId,
          membership_id: membershipId,
        })),
      )
      .execute();
  }

  /**
   * The checklist version, answers and file items a visit is to have. The
   * version stays while the checklist does; another checklist starts at its
   * newest version. Every answer and file must be for an item of its kind.
   */
  async function checklistOf(
    db: AssureDb,
    held: Pick<StoredVisit, 'checklist' | 'checklistAnswers'> | null,
    body: VisitUpdate,
  ) {
    const before = held?.checklist ?? null;
    const id = body.checklistId === undefined ? (before?.id ?? null) : body.checklistId;
    let version = before?.id === id ? before.version : null;
    if (id !== null && version === null) {
      const newest = await currentVersions(db)
        .where('c.id', '=', id)
        .where('c.archived_at', 'is', null)
        .executeTakeFirst();
      if (newest === undefined) throw deps.refuse(400, CHOOSE_CHECKLIST);
      version = toVersion(newest);
    }
    const answers =
      body.checklistAnswers ??
      (held !== null && held.checklist?.id === id ? held.checklistAnswers : {});
    const kinds = new Map(version?.items.map((item) => [item.id, item.kind]) ?? []);
    if (
      Object.entries(answers).some(([itemId, { kind }]) => kinds.get(itemId) !== kind) ||
      body.evidence.some(({ itemId }) => itemId !== null && kinds.get(itemId) !== 'file')
    ) {
      throw deps.refuse(400, CHECK_ANSWERS);
    }
    return {
      checklist_version_id: version?.id ?? null,
      checklist_answers: JSON.stringify(answers),
    };
  }

  /** Makes the attendees and evidence of a visit match `wanted`, keeping what is already there. */
  async function settle(
    db: AssureDb,
    visitId: string,
    wanted: Pick<VisitUpdate, 'attendeePersonIds' | 'evidence'>,
    actor: string,
  ): Promise<void> {
    const attendees = await db
      .selectFrom('assure.visit_attendee')
      .select(['id', 'person_id'])
      .where('visit_id', '=', visitId)
      .execute();
    const people = new Set(wanted.attendeePersonIds);
    const present = new Set(attendees.map(({ person_id: id }) => id));
    const gone = attendees.filter(({ person_id: id }) => !people.has(id));
    if (gone.length > 0) {
      await db
        .deleteFrom('assure.visit_attendee')
        .where(
          'id',
          'in',
          gone.map(({ id }) => id),
        )
        .execute();
    }
    const arriving = wanted.attendeePersonIds.filter((id) => !present.has(id));
    if (arriving.length > 0) {
      await db
        .insertInto('assure.visit_attendee')
        .values((eb) =>
          arriving.map((personId) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            visit_id: visitId,
            person_id: personId,
          })),
        )
        .execute();
    }

    const held = await db
      .selectFrom('assure.visit_evidence')
      .select(['id', 'file_id', 'caption', 'item_id'])
      .where('visit_id', '=', visitId)
      .execute();
    const captions = new Map(wanted.evidence.map(({ fileId, caption }) => [fileId, caption]));
    const have = new Map(held.map((row) => [row.file_id, row]));
    const added = wanted.evidence.filter(({ fileId }) => !have.has(fileId));
    if (
      !(await filesReady(
        db,
        added.map(({ fileId }) => fileId),
      ))
    ) {
      throw deps.refuse(400, FILES_NOT_READY);
    }
    const removed = held.filter(({ file_id: fileId }) => !captions.has(fileId));
    if (removed.length > 0) {
      await db
        .deleteFrom('assure.visit_evidence')
        .where(
          'id',
          'in',
          removed.map(({ id }) => id),
        )
        .execute();
    }
    for (const { fileId, caption, itemId } of wanted.evidence) {
      const row = have.get(fileId);
      if (row !== undefined && (row.caption !== caption || row.item_id !== itemId)) {
        await db
          .updateTable('assure.visit_evidence')
          .set({ caption, item_id: itemId })
          .where('visit_id', '=', visitId)
          .where('file_id', '=', fileId)
          .execute();
      }
    }
    if (added.length > 0) {
      await db
        .insertInto('assure.visit_evidence')
        .values((eb) =>
          added.map(({ fileId, caption, itemId }) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            visit_id: visitId,
            file_id: fileId,
            caption,
            item_id: itemId,
            added_by: actor,
          })),
        )
        .execute();
    }
  }

  const shape = (body: VisitUpdate) => ({
    visited_on: body.visitedOn,
    planned: body.planned,
    visit_type: body.type,
    findings: body.findings,
    follow_ups: JSON.stringify(body.followUps),
  });

  /** Newest first, as summaries with no findings, so no sensitive read. */
  async function listVisits({ tx, input }: Args<{ query: unknown }>) {
    const query = visitQuerySchema.safeParse(input.query);
    if (!query.success) throw deps.refuse(400, 'Check the filters and try again.');
    const after = query.data.cursor === undefined ? null : decodeCursor(query.data.cursor);
    if (query.data.cursor !== undefined && after === null) throw deps.refuse(400, BAD_PAGE);
    const { visits, next } = await visitPage(tx, query.data, after);
    const names = new Map(
      (
        await organisationSummaries(
          tx,
          visits.map(({ organisationId }) => organisationId),
        )
      ).map(({ id, name }) => [id, name]),
    );
    return {
      visits: visits.map((visit) => ({
        ...visit,
        organisationName: names.get(visit.organisationId) ?? NO_NAME,
      })),
      nextCursor: next === null ? null : encodeCursor(next.visitedOn, next.id),
    };
  }

  async function createVisit({ tx, context, input }: Args<{ body: unknown }>) {
    const parsed = visitInputSchema.safeParse(input.body);
    if (!parsed.success) throw deps.refuse(400, CHECK_VISIT);
    const body = parsed.data;
    const [organisation] = await organisationSummaries(tx, [body.organisationId]);
    if (organisation === undefined) {
      throw deps.refuse(400, 'Choose an organisation from your records.');
    }
    if (body.applicationId !== null) {
      const applicant = await deps.readApplicant(tx, body.applicationId);
      if (applicant?.organisationId !== body.organisationId) {
        throw deps.refuse(400, "Choose an application from this organisation's submissions.");
      }
    }
    const db = assureDb(tx);
    const actor = context.membership.id;
    const checklist = await checklistOf(db, null, body);
    const id = await guarded(async () => {
      const { id: created } = await db
        .insertInto('assure.monitoring_visit')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          organisation_id: body.organisationId,
          application_id: body.applicationId,
          ...shape(body),
          ...checklist,
          recorded_by: actor,
          updated_by: actor,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await settle(db, created, body, actor);
      await settleMembers(tx, created, body.goingIds ?? []);
      return created;
    });
    await context.audit.record({
      action: 'assure.visit.recorded',
      entityId: id,
      subjectPartyId: body.organisationId,
      changes: { 'assure.monitoring_visit.visit_type': { after: body.type } },
    });
    return found(tx, id);
  }

  /** A replay of a recording: the visit as it reads now, to the member who recorded it. */
  const replayVisit = ({ tx, id }: { tx: Tx; id: string | null }) => found(tx, idOrNotFound(id));

  async function getVisit({ tx, context, input }: Args<{ params: { visitId: string } }>) {
    const visit = await found(tx, idOrNotFound(input.params.visitId));
    await context.audit.read({
      action: 'assure.visit.viewed',
      entityId: visit.id,
      subjectPartyId: visit.organisationId,
    });
    return visit;
  }

  async function updateVisit({
    tx,
    context,
    input,
  }: Args<{ params: { visitId: string }; body: unknown }>) {
    const visitId = idOrNotFound(input.params.visitId);
    const parsed = visitUpdateSchema.safeParse(input.body);
    if (!parsed.success) throw deps.refuse(400, CHECK_VISIT);
    return changeVisit(tx, context, visitId, parsed.data);
  }

  /** Saves a visit's whole record: from the console's form, or from what a phone sent back. */
  async function changeVisit(
    tx: Tx,
    context: ChecklistContext,
    visitId: string,
    body: VisitUpdate,
  ) {
    const organisationId = await lockVisit(tx, visitId);
    if (organisationId === null) throw deps.notFound();
    const db = assureDb(tx);
    const before = await readVisit(tx, visitId);
    if (before === null) throw deps.notFound();
    const checklist = await checklistOf(db, before, body);
    const actor = context.membership.id;
    await guarded(async () => {
      await db
        .updateTable('assure.monitoring_visit')
        .set({ ...shape(body), ...checklist, updated_by: actor })
        .where('id', '=', visitId)
        .execute();
      await settle(db, visitId, body, actor);
      if (body.goingIds !== undefined) await settleMembers(tx, visitId, body.goingIds);
    });
    const after = await readVisit(tx, visitId);
    if (after === null) throw deps.notFound();
    await context.audit.record({
      action: 'assure.visit.updated',
      entityId: visitId,
      subjectPartyId: organisationId,
      ...whatChanged(before, after),
    });
    // Each person taken off or added is an event about them, so an erasure finds their name.
    const [had, has] = [before.attendeePersonIds, after.attendeePersonIds];
    const gone = had.filter((id) => !has.includes(id));
    const names = await peopleByIds(tx, gone);
    for (const personId of [...gone, ...has.filter((id) => !had.includes(id))]) {
      const name = gone.includes(personId) ? (names.get(personId)?.name ?? null) : null;
      await context.audit.record({
        action: 'assure.visit.updated',
        entityId: visitId,
        subjectPartyId: personId,
        changes: { 'assure.visit_attendee.person_id': {} },
        ...(name === null ? {} : { earlier: { 'assure.visit_attendee.person_id': name } }),
      });
    }
    return found(tx, visitId);
  }

  /** Whom and what a visit may be given. */
  async function getVisitChoices({ tx }: Args<unknown>) {
    const ids = await deps.visitors(tx);
    const names = await deps.memberNames(tx, ids);
    const members: Visitor[] = ids
      .map((membershipId) => ({ membershipId, name: names.get(membershipId) ?? null }))
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', LANGUAGE));
    const checklists = await currentVersions(assureDb(tx))
      .where('c.archived_at', 'is', null)
      .orderBy('v.name')
      .orderBy('c.id')
      .execute();
    return {
      members,
      checklists: checklists.map((row) => ({ id: row.checklist_id, version: toVersion(row) })),
    };
  }

  return {
    listVisits,
    createVisit,
    replayVisit,
    getVisit,
    getVisitChoices,
    updateVisit,
    /** For what a phone sent back (./fieldwork.ts), in the same transaction. */
    readVisitRecord: found,
    /** The visit as it stands, held against another change until the transaction ends. */
    holdVisitRecord: async (tx: Tx, visitId: string) => {
      if ((await lockVisit(tx, visitId)) === null) throw deps.notFound();
      return found(tx, visitId);
    },
    changeVisit,
  };
}
