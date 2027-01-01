// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Volunteers: adding someone from the shared record, moving them between the
// organisation's stages, recording what was seen, thanking them, and leaving.
// Names come from the party module when they are shown and are never stored
// here. Audit events name rows, stages and days, never a note or a message.

import { funderToday } from '@pixel-scientists/db';
import { addDays, addMonths } from '@pixel-scientists/domain/platform';

import type {
  ApplicationPage,
  ApplicationQuery,
  ApplicationSummary,
  Evidence,
  EvidenceInput,
  Involvement,
  InvolvementInput,
  LeaveInput,
  MoveInput,
  Person,
  PersonQuery,
  PersonVolunteering,
  StageKind,
  Thanks,
  ThanksInput,
  Volunteer,
  VolunteerChange,
  VolunteerInput,
  VolunteerPage,
  VolunteerQuery,
  VolunteerSummary,
} from '../contracts/index.ts';
import {
  PAGE,
  encodeCursor,
  helpers,
  iso,
  pastMoment,
  toMillisecond,
  unique,
  volunteersDb,
  type Args,
  type Tx,
  type VolunteersContext,
  type VolunteersDependencies,
} from './context.ts';
import { volunteerTeller } from './notices.ts';
import {
  askedByRoles,
  missingFor,
  readEvidence,
  readinessOf,
  stateOf,
  type EvidenceRow,
} from './readiness.ts';
import { giveUpShifts } from './shifts.ts';
import { readLists, readRequirements, readRules, readStages, type StageRow } from './settings.ts';

export interface VolunteerParams {
  readonly params: { readonly volunteerId: string };
}

/** The `YYYY-MM` of each of the last twelve months, oldest first, the last holding `today`. */
export function lastTwelveMonths(today: string): string[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  return Array.from({ length: 12 }, (_, index) =>
    new Date(Date.UTC(year, month - 11 + index, 1)).toISOString().slice(0, 7),
  );
}

/**
 * Moves someone to a stage and keeps the history. A stage's kind says what
 * else is true: the first active stage starts them in the role, and an ended
 * one finishes it.
 */
export async function applyMove(
  tx: Tx,
  context: VolunteersContext,
  involvement: {
    readonly id: string;
    readonly stageId: string | null;
    readonly startedOn: string | null;
  },
  to: Pick<StageRow, 'id' | 'kind'>,
  input: { readonly today: string; readonly missing: number; readonly note: string },
): Promise<void> {
  const db = volunteersDb(tx);
  await db
    .updateTable('volunteers.involvement')
    .set({
      stage_id: to.id,
      ...(to.kind === 'active' && involvement.startedOn === null
        ? { started_on: input.today }
        : {}),
      ...(to.kind === 'ended' ? { ended_on: input.today } : {}),
      updated_by: context.membership.id,
    })
    .where('id', '=', involvement.id)
    .execute();
  await db
    .insertInto('volunteers.stage_move')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      involvement_id: involvement.id,
      from_stage_id: involvement.stageId,
      to_stage_id: to.id,
      missing: input.missing,
      note: input.note,
      created_by: context.membership.id,
    }))
    .execute();
}

/** A person's volunteer row, made the day they first get in touch. */
export async function ensureVolunteer(
  tx: Tx,
  context: VolunteersContext,
  personId: string,
  sinceOn: string,
): Promise<{ readonly id: string; readonly left: boolean }> {
  const db = volunteersDb(tx);
  const made = await db
    .insertInto('volunteers.volunteer')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      person_id: personId,
      since_on: sinceOn,
      created_by: context.membership.id,
      updated_by: context.membership.id,
    }))
    .onConflict((oc) => oc.columns(['tenant_id', 'person_id']).doNothing())
    .returning('id')
    .executeTakeFirst();
  if (made !== undefined) {
    await context.audit.record({
      action: 'volunteers.volunteer.added',
      entityId: made.id,
      changes: { 'volunteers.volunteer.since_on': { after: sinceOn } },
    });
    return { id: made.id, left: false };
  }
  const row = await db
    .selectFrom('volunteers.volunteer')
    .select(['id', 'left_on'])
    .where('person_id', '=', personId)
    .executeTakeFirstOrThrow();
  return { id: row.id, left: row.left_on !== null };
}

/** Adds someone to a role at a stage, and answers the involvement's id. */
export async function addInvolvement(
  tx: Tx,
  context: VolunteersContext,
  input: {
    readonly volunteerId: string;
    readonly roleId: string;
    readonly stage: Pick<StageRow, 'id' | 'kind'>;
    readonly source: 'portal' | 'staff';
    readonly responseId: string | null;
    readonly message: string;
    readonly today: string;
  },
): Promise<string> {
  const db = volunteersDb(tx);
  const { id } = await db
    .insertInto('volunteers.involvement')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      volunteer_id: input.volunteerId,
      role_id: input.roleId,
      stage_id: input.stage.id,
      source: input.source,
      response_id: input.responseId,
      message: input.message,
      started_on: input.stage.kind === 'active' ? input.today : null,
      created_by: context.membership.id,
      updated_by: context.membership.id,
    }))
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('volunteers.stage_move')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      involvement_id: id,
      to_stage_id: input.stage.id,
      created_by: context.membership.id,
    }))
    .execute();
  await context.audit.record({
    action:
      input.source === 'portal' ? 'volunteers.involvement.applied' : 'volunteers.involvement.added',
    entityId: id,
    changes: {
      'volunteers.involvement.role_id': { after: input.roleId },
      'volunteers.involvement.stage_id': { after: input.stage.id },
    },
  });
  return id;
}

/** Whether someone is in a role now or waiting to hear. */
export async function openInvolvement(tx: Tx, volunteerId: string, roleId: string) {
  return volunteersDb(tx)
    .selectFrom('volunteers.involvement')
    .select('id')
    .where('volunteer_id', '=', volunteerId)
    .where('role_id', '=', roleId)
    .where('ended_on', 'is', null)
    .executeTakeFirst();
}

export function peopleHandlers(deps: VolunteersDependencies) {
  const { refuse, field, place, now, namesOf, personOf } = helpers(deps);
  const tell = volunteerTeller(deps);

  async function readVolunteer(tx: Tx, volunteerId: string, lock = false) {
    const query = volunteersDb(tx)
      .selectFrom('volunteers.volunteer')
      .select((eb) => [
        'id',
        'person_id',
        eb.cast<string>('since_on', 'text').as('since_on'),
        eb.cast<string | null>('left_on', 'text').as('left_on'),
        'leaving_reason_id',
        'note',
        'updated_at',
      ])
      .where('id', '=', volunteerId)
      .where('cleared_at', 'is', null);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  type VolunteerRow = Awaited<ReturnType<typeof readVolunteer>>;

  const stageRef = (stage: { id: string; name: string; kind: string }) => ({
    id: stage.id,
    name: stage.name,
    kind: stage.kind as StageKind,
  });

  /** The rows of a list with their roles, hours and what is missing. */
  async function summaries(
    tx: Tx,
    rows: readonly Pick<VolunteerRow, 'id' | 'person_id' | 'since_on' | 'left_on'>[],
  ): Promise<VolunteerSummary[]> {
    if (rows.length === 0) return [];
    const db = volunteersDb(tx);
    const today = await funderToday(tx, now());
    const ids = rows.map((row) => row.id);
    const names = await namesOf(tx, rows);
    const roles = await db
      .selectFrom('volunteers.involvement as i')
      .innerJoin('volunteers.role as r', 'r.id', 'i.role_id')
      .innerJoin('volunteers.stage as s', 's.id', 'i.stage_id')
      .select(['i.volunteer_id', 'r.id', 'r.title', 's.id as stage_id', 's.name', 's.kind'])
      .where('i.volunteer_id', 'in', ids)
      .where('i.ended_on', 'is', null)
      .orderBy('r.title')
      .execute();
    const hours = await db
      .selectFrom('volunteers.hours')
      .select((eb) => ['volunteer_id', eb.fn.sum<string>('minutes').as('minutes')])
      .where('volunteer_id', 'in', ids)
      .where('status', '=', 'confirmed')
      .where('worked_on', '>', addDays(today, -365))
      .groupBy('volunteer_id')
      .execute();
    const missing = await missingFor(
      tx,
      ids.map((volunteerId) => ({
        volunteerId,
        roleIds: roles.flatMap((role) => (role.volunteer_id === volunteerId ? [role.id] : [])),
      })),
      today,
    );
    return rows.map((row) => ({
      id: row.id,
      person: personOf(names, row.person_id),
      sinceOn: row.since_on,
      leftOn: row.left_on,
      roles: roles
        .filter((role) => role.volunteer_id === row.id)
        .map((role) => ({
          id: role.id,
          title: role.title,
          stage: stageRef({ id: role.stage_id, name: role.name, kind: role.kind }),
        })),
      minutesLastYear: Number(hours.find((entry) => entry.volunteer_id === row.id)?.minutes ?? 0),
      missing: missing.get(row.id) ?? 0,
    }));
  }

  async function listVolunteers({
    tx,
    input,
  }: Args<{ body: VolunteerQuery }>): Promise<VolunteerPage> {
    const { search, state, role, cursor } = input.body;
    const after = place(cursor);
    let query = volunteersDb(tx)
      .selectFrom('volunteers.volunteer as v')
      .where('v.cleared_at', 'is', null);
    if (search !== undefined && search !== '') {
      const found = await deps.peopleMatching(tx, search);
      if (found.length === 0) return { items: [], total: 0, nextCursor: null };
      query = query.where('v.person_id', 'in', [...found]);
    }
    if (state === 'left') query = query.where('v.left_on', 'is not', null);
    else if (state !== undefined) query = query.where('v.left_on', 'is', null);
    const inKind = state === undefined || state === 'left' || state === 'none' ? null : state;
    if (inKind !== null || role !== undefined) {
      query = query.where((eb) => {
        let open = eb
          .selectFrom('volunteers.involvement as i')
          .innerJoin('volunteers.stage as s', 's.id', 'i.stage_id')
          .select('i.id')
          .whereRef('i.volunteer_id', '=', 'v.id');
        if (state !== 'left') open = open.where('i.ended_on', 'is', null);
        if (inKind !== null) open = open.where('s.kind', '=', inKind);
        if (role !== undefined) open = open.where('i.role_id', '=', role);
        return eb.exists(open);
      });
    }
    if (state === 'none') {
      query = query.where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('volunteers.involvement as i')
              .select('i.id')
              .whereRef('i.volunteer_id', '=', 'v.id')
              .where('i.ended_on', 'is', null),
          ),
        ),
      );
    }
    const { total } = await query
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();
    const rows = await query
      .select((eb) => [
        'v.id',
        'v.person_id',
        eb.cast<string>('v.since_on', 'text').as('since_on'),
        eb.cast<string | null>('v.left_on', 'text').as('left_on'),
      ])
      .$if(after !== null, (page) =>
        page.where((eb) =>
          eb.or([
            eb('v.since_on', '<', after?.at ?? ''),
            eb.and([eb('v.since_on', '=', after?.at ?? ''), eb('v.id', '>', after?.id ?? '')]),
          ]),
        ),
      )
      .orderBy('v.since_on', 'desc')
      .orderBy('v.id')
      .limit(PAGE + 1)
      .execute();
    const page = rows.slice(0, PAGE);
    const last = page.at(-1);
    return {
      items: await summaries(tx, page),
      total: Number(total),
      nextCursor:
        rows.length > PAGE && last !== undefined
          ? encodeCursor({ at: last.since_on, id: last.id })
          : null,
    };
  }

  async function readPersonVolunteering({
    tx,
    input,
  }: Args<{ query: PersonQuery }>): Promise<PersonVolunteering> {
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.volunteer')
      .select((eb) => [
        'id',
        'person_id',
        eb.cast<string>('since_on', 'text').as('since_on'),
        eb.cast<string | null>('left_on', 'text').as('left_on'),
      ])
      .where('person_id', '=', input.query.person)
      .executeTakeFirst();
    if (row === undefined) return { volunteer: null };
    return { volunteer: (await summaries(tx, [row]))[0] ?? null };
  }

  /** People applying, each with when they reached the stage they are at. */
  async function applications(
    tx: Tx,
    query: ApplicationQuery,
    limit: number,
  ): Promise<{ items: ApplicationSummary[]; more: boolean }> {
    const after = place(query.cursor);
    let rowsQuery = volunteersDb(tx)
      .selectFrom('volunteers.involvement as i')
      .innerJoin('volunteers.stage as s', 's.id', 'i.stage_id')
      .innerJoin('volunteers.role as r', 'r.id', 'i.role_id')
      .innerJoin('volunteers.volunteer as v', 'v.id', 'i.volunteer_id')
      .select((eb) => [
        'i.id',
        'i.volunteer_id',
        'i.source',
        'i.created_at',
        'v.person_id',
        'r.id as role_id',
        'r.title',
        's.id as stage_id',
        's.name',
        's.kind',
        eb
          .selectFrom('volunteers.stage_move as m')
          .select((inner) => inner.fn.max<Date | null>('m.created_at').as('at'))
          .whereRef('m.involvement_id', '=', 'i.id')
          .as('moved_at'),
      ])
      .where('i.ended_on', 'is', null)
      .where('s.kind', '=', 'applying');
    if (query.role !== undefined) rowsQuery = rowsQuery.where('i.role_id', '=', query.role);
    if (query.stage !== undefined) rowsQuery = rowsQuery.where('i.stage_id', '=', query.stage);
    if (after !== null) {
      rowsQuery = rowsQuery.where((eb) => pastMoment(eb, 'i.created_at', 'i.id', '>', after));
    }
    const rows = await rowsQuery
      .orderBy((eb) => toMillisecond(eb, 'i.created_at'))
      .orderBy('i.id')
      .limit(limit + 1)
      .execute();
    const page = rows.slice(0, limit);
    const today = await funderToday(tx, now());
    const names = await namesOf(tx, page);
    // One person may be applying for two roles, so each application is counted alone.
    const counted = await Promise.all(
      page.map((row) =>
        missingFor(tx, [{ volunteerId: row.volunteer_id, roleIds: [row.role_id] }], today),
      ),
    );
    return {
      more: rows.length > limit,
      items: page.map((row, index) => ({
        id: row.id,
        volunteerId: row.volunteer_id,
        person: personOf(names, row.person_id),
        role: { id: row.role_id, title: row.title },
        stage: stageRef({ id: row.stage_id, name: row.name, kind: row.kind }),
        source: row.source as ApplicationSummary['source'],
        appliedAt: iso(row.created_at),
        stageSince: iso(row.moved_at ?? row.created_at),
        missing: counted[index]?.get(row.volunteer_id) ?? 0,
      })),
    };
  }

  async function listVolunteerApplications({
    tx,
    input,
  }: Args<{ query: ApplicationQuery }>): Promise<ApplicationPage> {
    const { query } = input;
    const stages = (await readStages(tx)).filter(
      (stage) => stage.kind === 'applying' && stage.archived_at === null,
    );
    const counts = await volunteersDb(tx)
      .selectFrom('volunteers.involvement')
      .select((eb) => ['stage_id', eb.fn.countAll<string>().as('n')])
      .where('ended_on', 'is', null)
      .$if(query.role !== undefined, (rows) => rows.where('role_id', '=', query.role ?? ''))
      .groupBy('stage_id')
      .execute();
    const people = (id: string) => Number(counts.find((row) => row.stage_id === id)?.n ?? 0);
    const page = await applications(tx, query, PAGE);
    const last = page.items.at(-1);
    return {
      stages: stages.map((stage) => ({ ...stageRef(stage), people: people(stage.id) })),
      items: page.items,
      total: stages
        .filter((stage) => query.stage === undefined || stage.id === query.stage)
        .reduce((sum, stage) => sum + people(stage.id), 0),
      nextCursor:
        page.more && last !== undefined ? encodeCursor({ at: last.appliedAt, id: last.id }) : null,
    };
  }

  const evidenceView = (
    row: EvidenceRow,
    all: readonly EvidenceRow[],
    needs: ReadonlyMap<string, { id: string; name: string; kind: string; quantity: number }>,
    names: ReadonlyMap<string, string | null>,
    today: string,
    remindDays: number,
  ): Evidence => {
    const need = needs.get(row.requirement_id);
    const later = all.filter(
      (other) =>
        other.requirement_id === row.requirement_id &&
        other.status === 'seen' &&
        other.id !== row.id &&
        row.seen_on !== null &&
        (other.seen_on ?? '') > row.seen_on,
    );
    return {
      id: row.id,
      requirement: {
        id: row.requirement_id,
        name: need?.name ?? '',
        kind: (need?.kind ?? 'check') as Evidence['requirement']['kind'],
      },
      status: row.status as Evidence['status'],
      state: stateOf(row, today, remindDays),
      level: row.level,
      detail: row.detail,
      seenOn: row.seen_on,
      seenBy: row.seen_by === null ? null : (names.get(row.seen_by) ?? null),
      expiresOn: row.expires_on,
      replaced: later.length >= (need?.quantity ?? 1),
      updatedAt: iso(row.updated_at),
    };
  };

  async function toVolunteer(tx: Tx, volunteerId: string): Promise<Volunteer> {
    const db = volunteersDb(tx);
    const row = await readVolunteer(tx, volunteerId);
    const today = await funderToday(tx, now());
    const remindDays = (await readRules(tx))?.remind_days ?? 30;
    const person: Person = personOf(await namesOf(tx, [row]), row.person_id);
    const requirements = await readRequirements(tx);
    const needs = new Map(requirements.map((need) => [need.id, need]));
    const evidence = await readEvidence(tx, [volunteerId]);
    const involvements = await db
      .selectFrom('volunteers.involvement as i')
      .innerJoin('volunteers.role as r', 'r.id', 'i.role_id')
      .innerJoin('volunteers.stage as s', 's.id', 'i.stage_id')
      .select((eb) => [
        'i.id',
        'i.source',
        'i.message',
        'i.response_id',
        'i.created_at',
        eb.cast<string | null>('i.started_on', 'text').as('started_on'),
        eb.cast<string | null>('i.ended_on', 'text').as('ended_on'),
        'r.id as role_id',
        'r.title',
        'r.application_form_id',
        's.id as stage_id',
        's.name',
        's.kind',
      ])
      .where('i.volunteer_id', '=', volunteerId)
      .orderBy((eb) => eb('i.ended_on', 'is', null), 'desc')
      .orderBy('i.created_at', 'desc')
      .execute();
    const moves =
      involvements.length === 0
        ? []
        : await db
            .selectFrom('volunteers.stage_move as m')
            .innerJoin('volunteers.stage as t', 't.id', 'm.to_stage_id')
            .leftJoin('volunteers.stage as f', 'f.id', 'm.from_stage_id')
            .select([
              'm.id',
              'm.involvement_id',
              'f.name as from',
              't.name as to',
              'm.missing',
              'm.note',
              'm.created_at',
              'm.created_by',
            ])
            .where(
              'm.involvement_id',
              'in',
              involvements.map((entry) => entry.id),
            )
            .orderBy('m.created_at', 'desc')
            .orderBy('m.id')
            .execute();
    const thanks = await db
      .selectFrom('volunteers.thanks as t')
      .innerJoin('volunteers.list_item as k', 'k.id', 't.kind_id')
      .select((eb) => [
        't.id',
        'k.name as kind',
        eb.cast<string>('t.given_on', 'text').as('given_on'),
        't.message',
        't.shown',
        't.created_by',
      ])
      .where('t.volunteer_id', '=', volunteerId)
      .orderBy('t.given_on', 'desc')
      .orderBy('t.id')
      .execute();
    const names = await deps.memberNames(
      tx,
      unique([
        ...moves.flatMap((move) => (move.created_by === null ? [] : [move.created_by])),
        ...thanks.map((entry) => entry.created_by),
        ...evidence.flatMap((entry) => (entry.seen_by === null ? [] : [entry.seen_by])),
      ]),
    );
    const asked = await askedByRoles(
      tx,
      involvements.map((entry) => entry.role_id),
    );
    const months = lastTwelveMonths(today);
    const hours = await db
      .selectFrom('volunteers.hours')
      .select((eb) => [
        'status',
        eb.fn<string>('to_char', ['worked_on', eb.val('YYYY-MM')]).as('month'),
        eb('worked_on', '>', addDays(today, -365)).as('recent'),
        eb.fn.sum<string>('minutes').as('minutes'),
      ])
      .where('volunteer_id', '=', volunteerId)
      .groupBy(['status', 'month', 'recent'])
      .execute();
    const sum = (rows: typeof hours) =>
      rows.reduce((total, entry) => total + Number(entry.minutes), 0);
    const confirmed = hours.filter((entry) => entry.status === 'confirmed');
    const bookings = await db
      .selectFrom('volunteers.booking')
      .select((eb) => ['status', eb.fn.countAll<string>().as('n')])
      .where('volunteer_id', '=', volunteerId)
      .groupBy('status')
      .execute();
    const booked = (status: string) =>
      Number(bookings.find((entry) => entry.status === status)?.n ?? 0);
    const reason =
      row.leaving_reason_id === null
        ? null
        : ((await readLists(tx)).find((item) => item.id === row.leaving_reason_id)?.name ?? null);
    return {
      id: row.id,
      person,
      sinceOn: row.since_on,
      leftOn: row.left_on,
      leavingReason: reason,
      note: row.note,
      involvements: involvements.map((entry): Involvement => ({
        id: entry.id,
        role: { id: entry.role_id, title: entry.title },
        stage: stageRef({ id: entry.stage_id, name: entry.name, kind: entry.kind }),
        source: entry.source as Involvement['source'],
        message: entry.message,
        responseId: entry.response_id,
        formId: entry.response_id === null ? null : entry.application_form_id,
        startedOn: entry.started_on,
        endedOn: entry.ended_on,
        createdAt: iso(entry.created_at),
        readiness: readinessOf(
          asked.filter((need) => need.role_id === entry.role_id),
          evidence,
          today,
        ),
        moves: moves
          .filter((move) => move.involvement_id === entry.id)
          .map((move) => ({
            id: move.id,
            from: move.from,
            to: move.to,
            missing: move.missing,
            note: move.note,
            at: iso(move.created_at),
            by: move.created_by === null ? null : (names.get(move.created_by) ?? null),
          })),
      })),
      evidence: evidence.map((entry) =>
        evidenceView(entry, evidence, needs, names, today, remindDays),
      ),
      thanks: thanks.map((entry): Thanks => ({
        id: entry.id,
        kind: entry.kind,
        givenOn: entry.given_on,
        message: entry.message,
        shown: entry.shown,
        by: names.get(entry.created_by) ?? null,
      })),
      figures: {
        minutes: sum(confirmed),
        minutesLastYear: sum(confirmed.filter((entry) => entry.recent)),
        minutesWaiting: sum(hours.filter((entry) => entry.status === 'logged')),
        shiftsAttended: booked('attended'),
        shiftsMissed: booked('missed'),
        months: months.map((month) => ({
          month,
          minutes: sum(confirmed.filter((entry) => entry.month === month)),
        })),
      },
      updatedAt: iso(row.updated_at),
    };
  }

  /** A stage in use now, by its id. */
  async function stageFor(tx: Tx, stageId: string): Promise<StageRow> {
    const stage = (await readStages(tx)).find(
      (found) => found.id === stageId && found.archived_at === null,
    );
    if (stage === undefined) throw field('stageId', 'stageGone');
    return stage;
  }

  /**
   * Refuses a member who would add themselves to a role or move their own
   * application on, unless an administrator has said that staff may.
   */
  async function mayPlace(tx: Tx, context: VolunteersContext, personId: string | null) {
    if (personId === null || (await readRules(tx))?.own_moves === true) return;
    if ((await deps.personFor(tx, context.session.userId)) === personId) throw refuse('ownMove');
  }

  /** Adds someone who is not already in the role, at the stage a member chose. */
  async function join(
    tx: Tx,
    context: VolunteersContext,
    volunteerId: string,
    { roleId, stageId }: InvolvementInput,
    /** The day they started, when a member adds someone who already volunteers. */
    startedOn: string,
  ): Promise<void> {
    const stage = await stageFor(tx, stageId);
    const role = await volunteersDb(tx)
      .selectFrom('volunteers.role')
      .select('status')
      .where('id', '=', roleId)
      .executeTakeFirst();
    if (role === undefined) throw deps.notFound();
    if (role.status === 'closed') throw field('roleId', 'roleClosed');
    if (stage.kind === 'ended') throw field('stageId', 'stageGone');
    if ((await openInvolvement(tx, volunteerId, roleId)) !== undefined) {
      throw field('roleId', 'alreadyIn');
    }
    await addInvolvement(tx, context, {
      volunteerId,
      roleId,
      stage,
      source: 'staff',
      responseId: null,
      message: '',
      today: startedOn,
    });
  }

  async function getVolunteer({ tx, input }: Args<VolunteerParams>): Promise<Volunteer> {
    return toVolunteer(tx, input.params.volunteerId);
  }

  async function addVolunteer({ tx, context, input }: Args<{ body: VolunteerInput }>) {
    const { body } = input;
    if ((await readRules(tx)) === null) throw refuse('notSetUp');
    if ((await deps.people(tx, [body.personId])).get(body.personId)?.current !== true) {
      throw field('personId', 'noPerson');
    }
    await mayPlace(tx, context, body.personId);
    if (body.sinceOn > (await funderToday(tx, now()))) throw field('sinceOn', 'futureDay');
    const { id, left } = await ensureVolunteer(tx, context, body.personId, body.sinceOn);
    if (left) throw refuse('left');
    await join(tx, context, id, body, body.sinceOn);
    return toVolunteer(tx, id);
  }

  async function updateVolunteer({
    tx,
    context,
    input,
  }: Args<VolunteerParams & { body: VolunteerChange }>) {
    const { volunteerId } = input.params;
    const { body } = input;
    const row = await readVolunteer(tx, volunteerId, true);
    if (body.sinceOn > (row.left_on ?? (await funderToday(tx, now())))) {
      throw field('sinceOn', 'futureDay');
    }
    await volunteersDb(tx)
      .updateTable('volunteers.volunteer')
      .set({ since_on: body.sinceOn, note: body.note, updated_by: context.membership.id })
      .where('id', '=', volunteerId)
      .execute();
    await context.audit.record({
      action: 'volunteers.volunteer.changed',
      entityId: volunteerId,
      changes: {
        ...(row.since_on === body.sinceOn
          ? {}
          : { 'volunteers.volunteer.since_on': { before: row.since_on, after: body.sinceOn } }),
        ...(row.note === body.note ? {} : { 'volunteers.volunteer.note': {} }),
      },
    });
    return toVolunteer(tx, volunteerId);
  }

  async function addVolunteerToRole({
    tx,
    context,
    input,
  }: Args<VolunteerParams & { body: InvolvementInput }>) {
    const { volunteerId } = input.params;
    const row = await readVolunteer(tx, volunteerId, true);
    if (row.left_on !== null) throw refuse('left');
    await mayPlace(tx, context, row.person_id);
    await join(tx, context, volunteerId, input.body, await funderToday(tx, now()));
    return toVolunteer(tx, volunteerId);
  }

  async function moveVolunteer({
    tx,
    context,
    input,
  }: Args<{ params: { involvementId: string }; body: MoveInput }>) {
    const { involvementId } = input.params;
    const { stageId, note, goAhead } = input.body;
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.involvement')
      .select((eb) => [
        'volunteer_id',
        'role_id',
        'stage_id',
        eb.cast<string | null>('started_on', 'text').as('started_on'),
        'ended_on',
        'source',
      ])
      .where('id', '=', involvementId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.ended_on !== null) throw refuse('ended');
    const stage = await stageFor(tx, stageId);
    if (row.stage_id === stage.id) throw field('stageId', 'sameStage');
    // Anyone may stop. Starting, or coming back from a break, is for somebody else to say.
    if (stage.kind !== 'ended') {
      await mayPlace(tx, context, (await readVolunteer(tx, row.volunteer_id)).person_id);
    }
    const today = await funderToday(tx, now());
    const missing =
      (
        await missingFor(tx, [{ volunteerId: row.volunteer_id, roleIds: [row.role_id] }], today)
      ).get(row.volunteer_id) ?? 0;
    if (missing > 0 && stage.gate === 'block') throw refuse('blocked');
    if (missing > 0 && stage.gate === 'warn' && !goAhead) throw refuse('missing');
    await applyMove(
      tx,
      context,
      { id: involvementId, stageId: row.stage_id, startedOn: row.started_on },
      stage,
      { today, missing, note },
    );
    if (stage.kind === 'ended') {
      await giveUpShifts(tx, context, row.volunteer_id, row.role_id, now());
    }
    await context.audit.record({
      action: 'volunteers.involvement.moved',
      entityId: involvementId,
      changes: {
        'volunteers.involvement.stage_id': { before: row.stage_id, after: stage.id },
        'volunteers.stage_move.missing': { after: missing },
      },
    });
    if (row.source === 'portal' && row.started_on === null) {
      await tell(tx, context, [{ volunteerId: row.volunteer_id, kind: 'application' }]);
    }
    return toVolunteer(tx, row.volunteer_id);
  }

  async function recordVolunteerLeft({
    tx,
    context,
    input,
  }: Args<VolunteerParams & { body: LeaveInput }>) {
    const { volunteerId } = input.params;
    const { leftOn, reasonId, stageId } = input.body;
    const db = volunteersDb(tx);
    const row = await readVolunteer(tx, volunteerId, true);
    if (row.left_on !== null) throw refuse('left');
    const today = await funderToday(tx, now());
    if (leftOn > today || leftOn < row.since_on) throw field('leftOn', 'futureDay');
    const stage = await stageFor(tx, stageId);
    if (stage.kind !== 'ended') throw field('stageId', 'stageGone');
    if (
      reasonId !== null &&
      !(await readLists(tx)).some(
        (item) =>
          item.id === reasonId && item.list === 'leaving_reason' && item.archived_at === null,
      )
    ) {
      throw field('reasonId', 'itemGone');
    }
    const open = await db
      .selectFrom('volunteers.involvement')
      .select((eb) => [
        'id',
        'stage_id',
        eb.cast<string | null>('started_on', 'text').as('started_on'),
      ])
      .where('volunteer_id', '=', volunteerId)
      .where('ended_on', 'is', null)
      .execute();
    for (const entry of open) {
      await applyMove(
        tx,
        context,
        { id: entry.id, stageId: entry.stage_id, startedOn: entry.started_on },
        stage,
        {
          // Never before they started in the role, whatever day they left on.
          today: entry.started_on !== null && entry.started_on > leftOn ? entry.started_on : leftOn,
          missing: 0,
          note: '',
        },
      );
    }
    // A place on a shift to come is given up, so it shows as one to fill.
    await giveUpShifts(tx, context, volunteerId, null, now());
    await db
      .updateTable('volunteers.volunteer')
      .set({ left_on: leftOn, leaving_reason_id: reasonId, updated_by: context.membership.id })
      .where('id', '=', volunteerId)
      .execute();
    await context.audit.record({
      action: 'volunteers.volunteer.left',
      entityId: volunteerId,
      changes: {
        'volunteers.volunteer.left_on': { after: leftOn },
        'volunteers.volunteer.leaving_reason_id': { after: reasonId },
      },
    });
    return toVolunteer(tx, volunteerId);
  }

  async function recordVolunteerBack({ tx, context, input }: Args<VolunteerParams>) {
    const { volunteerId } = input.params;
    const row = await readVolunteer(tx, volunteerId, true);
    if (row.left_on === null) throw refuse('notLeft');
    // Their record is kept from today, whether or not they are given a role.
    const backOn = await funderToday(tx, now());
    await volunteersDb(tx)
      .updateTable('volunteers.volunteer')
      .set({
        left_on: null,
        back_on: backOn,
        leaving_reason_id: null,
        updated_by: context.membership.id,
      })
      .where('id', '=', volunteerId)
      .execute();
    await context.audit.record({
      action: 'volunteers.volunteer.returned',
      entityId: volunteerId,
      changes: {
        'volunteers.volunteer.left_on': { before: row.left_on, after: null },
        'volunteers.volunteer.back_on': { after: backOn },
      },
    });
    return toVolunteer(tx, volunteerId);
  }

  /** The columns of a piece of evidence, once its requirement, level and days make sense. */
  async function evidenceValues(tx: Tx, input: EvidenceInput, by: string, kept?: EvidenceRow) {
    const need = (await readRequirements(tx)).find((found) => found.id === input.requirementId);
    if (need === undefined || (need.archived_at !== null && kept === undefined)) {
      throw field('requirementId', 'itemGone');
    }
    if (input.level !== '' && input.level !== kept?.level && !need.levels.includes(input.level)) {
      throw field('level', 'levelGone');
    }
    if (input.seenOn !== null && input.seenOn > (await funderToday(tx, now()))) {
      throw field('seenOn', 'futureDay');
    }
    const lapses =
      input.expiresOn ??
      (input.status === 'seen' && input.seenOn !== null && need.valid_months !== null
        ? addMonths(input.seenOn, need.valid_months)
        : null);
    // Whoever recorded that it was seen is who saw it. A later correction keeps them.
    const seenBy = input.seenOn === null ? null : (kept?.seen_by ?? by);
    return {
      status: input.status,
      level: input.level,
      detail: input.detail,
      seen_on: input.seenOn,
      seen_by: seenBy,
      expires_on: lapses,
    };
  }

  /** Refuses a member who would record, change or remove a check of their own. */
  async function notOwn(
    tx: Tx,
    context: VolunteersContext,
    { person_id }: Pick<VolunteerRow, 'person_id'>,
  ): Promise<void> {
    const mine = await deps.personFor(tx, context.session.userId);
    if (mine !== null && person_id === mine) throw refuse('evidenceOwn');
  }

  async function recordEvidence({
    tx,
    context,
    input,
  }: Args<VolunteerParams & { body: EvidenceInput }>) {
    const { volunteerId } = input.params;
    await notOwn(tx, context, await readVolunteer(tx, volunteerId));
    const by = context.membership.id;
    const values = await evidenceValues(tx, input.body, by);
    const db = volunteersDb(tx);
    // Something asked for and now seen is the same row, so nothing waits twice.
    const waiting =
      values.status === 'asked'
        ? undefined
        : await db
            .selectFrom('volunteers.evidence')
            .select('id')
            .where('volunteer_id', '=', volunteerId)
            .where('requirement_id', '=', input.body.requirementId)
            .where('status', '=', 'asked')
            .orderBy('created_at')
            .limit(1)
            .executeTakeFirst();
    const row =
      waiting === undefined
        ? await db
            .insertInto('volunteers.evidence')
            .values((eb) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              volunteer_id: volunteerId,
              requirement_id: input.body.requirementId,
              ...values,
              created_by: by,
              updated_by: by,
            }))
            .returning('id')
            .executeTakeFirstOrThrow()
        : await db
            .updateTable('volunteers.evidence')
            .set({ ...values, soon_told_at: null, lapsed_told_at: null, updated_by: by })
            .where('id', '=', waiting.id)
            .returning('id')
            .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'volunteers.evidence.recorded',
      entityId: row.id,
      changes: {
        'volunteers.evidence.requirement_id': { after: input.body.requirementId },
        'volunteers.evidence.status': { after: values.status },
        'volunteers.evidence.level': { after: values.level },
        'volunteers.evidence.seen_on': { after: values.seen_on },
        'volunteers.evidence.expires_on': { after: values.expires_on },
      },
    });
    return toVolunteer(tx, volunteerId);
  }

  async function ownEvidence(tx: Tx, volunteerId: string, evidenceId: string) {
    const row = (await readEvidence(tx, [volunteerId])).find((found) => found.id === evidenceId);
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function changeEvidence({
    tx,
    context,
    input,
  }: Args<{ params: { volunteerId: string; evidenceId: string }; body: EvidenceInput }>) {
    const { volunteerId, evidenceId } = input.params;
    const row = await ownEvidence(tx, volunteerId, evidenceId);
    await notOwn(tx, context, await readVolunteer(tx, volunteerId));
    if (row.requirement_id !== input.body.requirementId) throw field('requirementId', 'itemGone');
    const values = await evidenceValues(tx, input.body, context.membership.id, row);
    await volunteersDb(tx)
      .updateTable('volunteers.evidence')
      // A new lapse date is reminded about afresh.
      .set({
        ...values,
        soon_told_at: null,
        lapsed_told_at: null,
        updated_by: context.membership.id,
      })
      .where('id', '=', evidenceId)
      .execute();
    await context.audit.record({
      action: 'volunteers.evidence.changed',
      entityId: evidenceId,
      changes: {
        'volunteers.evidence.status': { before: row.status, after: values.status },
        'volunteers.evidence.level': { before: row.level, after: values.level },
        'volunteers.evidence.seen_on': { before: row.seen_on, after: values.seen_on },
        'volunteers.evidence.expires_on': { before: row.expires_on, after: values.expires_on },
      },
      ...(row.detail === values.detail
        ? {}
        : { earlier: { 'volunteers.evidence.detail': row.detail } }),
    });
    return toVolunteer(tx, volunteerId);
  }

  async function removeEvidence({
    tx,
    context,
    input,
  }: Args<{ params: { volunteerId: string; evidenceId: string } }>) {
    const { volunteerId, evidenceId } = input.params;
    const row = await ownEvidence(tx, volunteerId, evidenceId);
    await notOwn(tx, context, await readVolunteer(tx, volunteerId));
    const need = (await readRequirements(tx)).find(({ id }) => id === row.requirement_id);
    // Nothing else can show the check was ever made once the row has gone.
    await context.audit.record({
      action: 'volunteers.evidence.removed',
      entityId: evidenceId,
      changes: {
        'volunteers.requirement.name': { before: need?.name ?? null },
        'volunteers.evidence.status': { before: row.status },
        'volunteers.evidence.level': { before: row.level },
        'volunteers.evidence.seen_on': { before: row.seen_on },
        'volunteers.evidence.seen_by': { before: row.seen_by },
        'volunteers.evidence.expires_on': { before: row.expires_on },
      },
    });
    await volunteersDb(tx).deleteFrom('volunteers.evidence').where('id', '=', evidenceId).execute();
    return toVolunteer(tx, volunteerId);
  }

  async function giveThanks({ tx, context, input }: Args<VolunteerParams & { body: ThanksInput }>) {
    const { volunteerId } = input.params;
    const { body } = input;
    await readVolunteer(tx, volunteerId);
    if (body.givenOn > (await funderToday(tx, now()))) throw field('givenOn', 'futureDay');
    if (
      !(await readLists(tx)).some(
        (item) =>
          item.id === body.kindId && item.list === 'thanks_kind' && item.archived_at === null,
      )
    ) {
      throw field('kindId', 'itemGone');
    }
    const { id } = await volunteersDb(tx)
      .insertInto('volunteers.thanks')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        volunteer_id: volunteerId,
        kind_id: body.kindId,
        given_on: body.givenOn,
        message: body.message,
        shown: body.shown,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'volunteers.thanks.given',
      entityId: id,
      changes: {
        'volunteers.thanks.kind_id': { after: body.kindId },
        'volunteers.thanks.shown': { after: body.shown },
      },
    });
    return toVolunteer(tx, volunteerId);
  }

  async function removeThanks({
    tx,
    context,
    input,
  }: Args<{ params: { volunteerId: string; thanksId: string } }>) {
    const { volunteerId, thanksId } = input.params;
    const db = volunteersDb(tx);
    const row = await db
      .selectFrom('volunteers.thanks as t')
      .innerJoin('volunteers.list_item as k', 'k.id', 't.kind_id')
      .select((eb) => ['k.name', eb.cast<string>('t.given_on', 'text').as('given_on'), 't.shown'])
      .where('t.id', '=', thanksId)
      .where('t.volunteer_id', '=', volunteerId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'volunteers.thanks.removed',
      entityId: thanksId,
      changes: {
        'volunteers.list_item.name': { before: row.name },
        'volunteers.thanks.given_on': { before: row.given_on },
        'volunteers.thanks.shown': { before: row.shown },
      },
    });
    await db.deleteFrom('volunteers.thanks').where('id', '=', thanksId).execute();
    return toVolunteer(tx, volunteerId);
  }

  return {
    applications,
    handlers: {
      listVolunteers,
      readPersonVolunteering,
      listVolunteerApplications,
      getVolunteer,
      addVolunteer,
      updateVolunteer,
      addVolunteerToRole,
      moveVolunteer,
      recordVolunteerLeft,
      recordVolunteerBack,
      recordEvidence,
      changeEvidence,
      removeEvidence,
      giveThanks,
      removeThanks,
    },
  };
}
