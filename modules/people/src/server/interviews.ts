// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Interview times. A member adds a run of them for one interview stage, and
// a candidate at that stage takes one: on the portal, or when a member gives
// it to them. A time someone has cannot be changed or removed under them.

import type {
  BookSlot,
  Slot,
  SlotChange,
  SlotList,
  SlotOutcome,
  SlotQuery,
  SlotsInput,
} from '../contracts/index.ts';
import { blindTo } from './blind.ts';
import {
  constraintOf,
  helpers,
  iso,
  peopleDb,
  tenant,
  tenantOf,
  unique,
  type Args,
  type PeopleContext,
  type PeopleDependencies,
  type Tx,
} from './context.ts';
import { moving, type CandidateRow } from './moves.ts';
import { readStages } from './settings.ts';
import { holdVacancy } from './vacancies.ts';

export interface SlotParams {
  readonly params: { readonly slotId: string };
}

const MINUTE = 60_000;

/** The most times one list shows. */
const MAX_LIST = 500;

export function interviewHandlers(deps: PeopleDependencies) {
  const { refuse, field, now } = helpers(deps);
  const { hold, jobsAppliedFor, notApplied, tell } = moving(deps);

  async function toList(
    tx: Tx,
    context: PeopleContext,
    vacancyId: string | undefined,
  ): Promise<SlotList> {
    const db = peopleDb(tx);
    const { timeZone } = await tenantOf(tx);
    if (vacancyId !== undefined) await notApplied(tx, context, [{ vacancy_id: vacancyId }]);
    const applied = await jobsAppliedFor(tx, context);
    let query = db
      .selectFrom('people.slot as t')
      .innerJoin('people.vacancy as v', 'v.id', 't.vacancy_id')
      .innerJoin('people.stage as g', 'g.id', 't.stage_id')
      .leftJoin('people.candidate as c', 'c.id', 't.candidate_id')
      .select([
        't.id',
        't.vacancy_id',
        'v.title',
        't.stage_id',
        'g.name as stage',
        't.starts_at',
        't.ends_at',
        't.place',
        't.outcome',
        't.updated_at',
        't.candidate_id',
        'c.number',
        'c.person_id',
      ])
      .$if(applied.length > 0, (rows) => rows.where('t.vacancy_id', 'not in', [...applied]));
    query =
      vacancyId === undefined
        ? // Those over with nobody recorded as coming are still to do.
          query.where((eb) =>
            eb.or([
              eb('t.ends_at', '>', now()),
              eb.and([eb('t.candidate_id', 'is not', null), eb('t.outcome', 'is', null)]),
            ]),
          )
        : query.where('t.vacancy_id', '=', vacancyId);
    // One more than the list holds of each, to tell whether it is cut short.
    const everySlot = await query
      .orderBy('t.starts_at')
      .orderBy('t.id')
      .limit(MAX_LIST + 1)
      .execute();
    const slots = everySlot.slice(0, MAX_LIST);
    let waitingQuery = db
      .selectFrom('people.candidate as c')
      .innerJoin('people.stage as s', 's.id', 'c.stage_id')
      .select(['c.id', 'c.number', 'c.person_id', 'c.stage_id'])
      .where('s.kind', '=', 'interview')
      .where('c.cleared_at', 'is', null)
      .$if(applied.length > 0, (rows) => rows.where('c.vacancy_id', 'not in', [...applied]))
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('people.slot as t')
              .select('t.id')
              .whereRef('t.candidate_id', '=', 'c.id')
              .whereRef('t.stage_id', '=', 'c.stage_id'),
          ),
        ),
      );
    if (vacancyId !== undefined) waitingQuery = waitingQuery.where('c.vacancy_id', '=', vacancyId);
    const everyWaiting = await waitingQuery
      .orderBy('c.applied_at')
      .orderBy('c.id')
      .limit(MAX_LIST + 1)
      .execute();
    const waiting = everyWaiting.slice(0, MAX_LIST);
    // Someone who went back to shortlisting keeps the record of an interview, but not their name on it.
    const blind = await blindTo(tx, context);
    const met = new Set(waiting.map((row) => row.id));
    const kinds =
      blind.size === 0
        ? new Map<string, string>()
        : new Map(
            (
              await db
                .selectFrom('people.candidate as c')
                .innerJoin('people.stage as s', 's.id', 'c.stage_id')
                .select(['c.id', 's.kind'])
                .where('c.vacancy_id', 'in', [...blind])
                .where('s.kind', 'in', ['sift', 'unsuccessful', 'withdrawn'])
                .execute()
            ).map((row) => [row.id, row.kind]),
          );
    const hides = (id: string | null) => id !== null && !met.has(id) && kinds.has(id);
    const people = await deps.people(
      tx,
      unique([
        ...slots.flatMap((slot) =>
          slot.person_id === null || hides(slot.candidate_id) ? [] : [slot.person_id],
        ),
        ...waiting.flatMap((row) => (row.person_id === null ? [] : [row.person_id])),
      ]),
    );
    const named = (id: string | null) => (id === null ? null : (people.get(id)?.name ?? null));
    return {
      timeZone,
      slots: slots.map((slot): Slot => ({
        id: slot.id,
        vacancy: { id: slot.vacancy_id, name: slot.title },
        stage: { id: slot.stage_id, name: slot.stage },
        startsAt: iso(slot.starts_at),
        endsAt: iso(slot.ends_at),
        place: slot.place,
        candidate:
          slot.candidate_id === null || slot.number === null
            ? null
            : {
                id: slot.candidate_id,
                number: slot.number,
                // Asked of the application, not the person, who may be named for another job.
                name: hides(slot.candidate_id) ? null : named(slot.person_id),
              },
        outcome: slot.outcome as Slot['outcome'],
        updatedAt: iso(slot.updated_at),
      })),
      waiting: waiting.map((row) => ({
        id: row.id,
        number: row.number,
        name: named(row.person_id),
        stageId: row.stage_id,
      })),
      ...(everySlot.length > slots.length || everyWaiting.length > waiting.length
        ? { truncated: true }
        : {}),
    };
  }

  /** One time, held for a change. */
  async function heldSlot(tx: Tx, slotId: string) {
    const row = await peopleDb(tx)
      .selectFrom('people.slot')
      .select([
        'id',
        'vacancy_id',
        'stage_id',
        'candidate_id',
        'starts_at',
        'ends_at',
        'place',
        'outcome',
      ])
      .where('id', '=', slotId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function listInterviews({
    tx,
    context,
    input,
  }: Args<{ query: SlotQuery }>): Promise<SlotList> {
    return toList(tx, context, input.query.vacancy);
  }

  async function addInterviews({
    tx,
    context,
    input,
  }: Args<{ params: { vacancyId: string }; body: SlotsInput }>): Promise<SlotList> {
    const { vacancyId } = input.params;
    const { stageId, startsAt, minutes, gap, count, place } = input.body;
    const vacancy = await holdVacancy(tx, vacancyId);
    if (vacancy === undefined) throw deps.notFound();
    if (vacancy.status === 'cancelled') throw refuse('vacancyCancelled');
    const stage = (await readStages(tx)).find((one) => one.id === stageId);
    if (stage?.kind !== 'interview' || stage.archived_at !== null) {
      throw field('stageId', 'interviewStage');
    }
    const first = new Date(startsAt).getTime();
    if (first <= now().getTime()) throw field('startsAt', 'slotPast');
    const by = context.membership.id;
    const rows = await peopleDb(tx)
      .insertInto('people.slot')
      .values((eb) =>
        Array.from({ length: count }, (_, index) => {
          const starts = first + index * (minutes + gap) * MINUTE;
          return {
            tenant_id: tenant(eb),
            vacancy_id: vacancyId,
            stage_id: stageId,
            starts_at: new Date(starts),
            ends_at: new Date(starts + minutes * MINUTE),
            place,
            created_by: by,
            updated_by: by,
          };
        }),
      )
      .returning('id')
      .execute();
    for (const { id } of rows) {
      await context.audit.record({ action: 'people.slot.created', entityId: id });
    }
    return toList(tx, context, vacancyId);
  }

  async function changeInterview({
    tx,
    context,
    input,
  }: Args<SlotParams & { body: SlotChange }>): Promise<SlotList> {
    const { startsAt, minutes, place } = input.body;
    const slot = await heldSlot(tx, input.params.slotId);
    if (slot.candidate_id !== null) throw refuse('slotBooked');
    const starts = new Date(startsAt);
    if (starts <= now()) throw field('startsAt', 'slotPast');
    const ends = new Date(starts.getTime() + minutes * MINUTE);
    await peopleDb(tx)
      .updateTable('people.slot')
      .set({
        starts_at: starts,
        ends_at: ends,
        place,
        updated_by: context.membership.id,
      })
      .where('id', '=', slot.id)
      .execute();
    await context.audit.record({
      action: 'people.slot.changed',
      entityId: slot.id,
      changes: {
        'people.slot.starts_at': { before: iso(slot.starts_at), after: iso(starts) },
        'people.slot.ends_at': { before: iso(slot.ends_at), after: iso(ends) },
        'people.slot.place': { before: slot.place, after: place },
      },
    });
    return toList(tx, context, slot.vacancy_id);
  }

  async function removeInterview({ tx, context, input }: Args<SlotParams>): Promise<SlotList> {
    const slot = await heldSlot(tx, input.params.slotId);
    if (slot.candidate_id !== null) throw refuse('slotBooked');
    await context.audit.record({ action: 'people.slot.removed', entityId: slot.id });
    await peopleDb(tx).deleteFrom('people.slot').where('id', '=', slot.id).execute();
    return toList(tx, context, slot.vacancy_id);
  }

  /** Takes whoever has a time to come off it. */
  async function release(tx: Tx, context: PeopleContext, slotId: string): Promise<void> {
    // Audited first, while the row still says whose time it was.
    await context.audit.record({ action: 'people.slot.given_up', entityId: slotId });
    await peopleDb(tx)
      .updateTable('people.slot')
      .set({ candidate_id: null, booked_at: null, updated_by: context.membership.id })
      .where('id', '=', slotId)
      .execute();
  }

  /** Gives a held candidate a time, and takes them off the one they had at the same stage. */
  async function take(
    tx: Tx,
    context: PeopleContext,
    candidate: CandidateRow,
    slotId: string,
  ): Promise<void> {
    const slot = await heldSlot(tx, slotId);
    if (slot.vacancy_id !== candidate.vacancy_id) throw deps.notFound();
    if (candidate.kind !== 'interview' || slot.stage_id !== candidate.stage_id) {
      throw refuse('notInterview');
    }
    if (slot.candidate_id === candidate.id) return;
    if (slot.candidate_id !== null) throw refuse('slotTaken');
    if (slot.starts_at <= now()) throw refuse('slotPast');
    const had = await peopleDb(tx)
      .selectFrom('people.slot')
      .select(['id', 'starts_at', 'outcome'])
      .where('candidate_id', '=', candidate.id)
      .where('stage_id', '=', slot.stage_id)
      .forUpdate()
      .executeTakeFirst();
    if (had !== undefined) {
      // Their interview has happened, or was missed: what became of it stays on the record.
      if (had.outcome !== null || had.starts_at <= now()) throw refuse('alreadyBooked');
      await release(tx, context, had.id);
    }
    try {
      await peopleDb(tx)
        .updateTable('people.slot')
        .set({
          candidate_id: candidate.id,
          booked_at: now(),
          updated_by: context.membership.id,
        })
        .where('id', '=', slot.id)
        .execute();
    } catch (error) {
      if (constraintOf(error) === 'slot_one_each') throw refuse('alreadyBooked');
      throw error;
    }
    await context.audit.record({ action: 'people.slot.booked', entityId: slot.id });
  }

  async function bookInterview({
    tx,
    context,
    input,
  }: Args<SlotParams & { body: BookSlot }>): Promise<SlotList> {
    const { slotId } = input.params;
    const { candidateId, tell: telling } = input.body;
    if (candidateId === null) {
      // The candidate is held before the time, as booking one does, so the two never wait on each other.
      const had = await peopleDb(tx)
        .selectFrom('people.slot')
        .select('candidate_id')
        .where('id', '=', slotId)
        .executeTakeFirst();
      if (had === undefined) throw deps.notFound();
      if (had.candidate_id === null) throw refuse('slotNotBooked');
      const row = await hold(tx, had.candidate_id);
      await notApplied(tx, context, [row]);
      const slot = await heldSlot(tx, slotId);
      if (slot.candidate_id !== row.id) throw refuse('slotNotBooked');
      if (slot.outcome !== null) throw refuse('slotPast');
      await release(tx, context, slot.id);
      if (telling) await tell(tx, context, row, 'interview');
      return toList(tx, context, slot.vacancy_id);
    }
    const row = await hold(tx, candidateId);
    await notApplied(tx, context, [row]);
    await take(tx, context, row, slotId);
    if (telling) await tell(tx, context, row, 'interview');
    return toList(tx, context, row.vacancy_id);
  }

  async function recordInterview({
    tx,
    context,
    input,
  }: Args<SlotParams & { body: SlotOutcome }>): Promise<SlotList> {
    const slot = await heldSlot(tx, input.params.slotId);
    if (slot.candidate_id === null) throw refuse('slotNotBooked');
    if (slot.starts_at > now()) throw refuse('slotStarted');
    await notApplied(tx, context, [await hold(tx, slot.candidate_id)]);
    await peopleDb(tx)
      .updateTable('people.slot')
      .set({ outcome: input.body.outcome, updated_by: context.membership.id })
      .where('id', '=', slot.id)
      .execute();
    await context.audit.record({
      action: 'people.slot.attended',
      entityId: slot.id,
      changes: { 'people.slot.outcome': { before: slot.outcome, after: input.body.outcome } },
    });
    return toList(tx, context, slot.vacancy_id);
  }

  return {
    take,
    toList,
    handlers: {
      listInterviews,
      addInterviews,
      changeInterview,
      removeInterview,
      bookInterview,
      recordInterview,
    },
  };
}
