// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What every change to a candidate shares: holding the row, moving it from
// stage to stage with why, and telling the candidate there is news. A person
// makes each move. Nothing here chooses who, and a score never moves anyone.

import type { StageKind } from '../contracts/index.ts';
import { endedKinds } from '../contracts/index.ts';
import {
  constraintOf,
  helpers,
  peopleDb,
  tenant,
  unique,
  type PeopleContext,
  type PeopleDependencies,
  type Tx,
} from './context.ts';
import { readCriteria, readSheets, usedAt } from './scores.ts';
import { readRules, type StageRow } from './settings.ts';

const columns = [
  'c.id',
  'c.vacancy_id',
  'c.number',
  'c.person_id',
  'c.source',
  'c.heard_id',
  'c.response_id',
  'c.message',
  'c.note',
  'c.stage_id',
  'c.applied_at',
  'c.updated_at',
  'c.ended_at',
  'c.cleared_at',
  'c.created_by',
  's.kind',
  's.name as stage_name',
] as const;

export const candidateRows = (tx: Tx) =>
  peopleDb(tx)
    .selectFrom('people.candidate as c')
    .innerJoin('people.stage as s', 's.id', 'c.stage_id')
    .select(columns)
    .$narrowType<{ kind: StageKind }>();

export type CandidateRow = Awaited<
  ReturnType<ReturnType<typeof candidateRows>['executeTakeFirstOrThrow']>
>;

/** Candidates held until the request ends, in an order no two requests can lock each other in. */
export async function holdCandidates(tx: Tx, ids: readonly string[]): Promise<CandidateRow[]> {
  return candidateRows(tx)
    .where('c.id', 'in', unique(ids))
    .orderBy('c.id')
    .forUpdate('c')
    .execute();
}

/** Those of the candidates whom fewer people have scored than their vacancy asks for. */
export async function tooFewScores(
  tx: Tx,
  candidates: readonly { readonly id: string; readonly vacancy_id: string }[],
): Promise<string[]> {
  if (candidates.length === 0) return [];
  const vacancyIds = unique(candidates.map((candidate) => candidate.vacancy_id));
  const needed = new Map(
    (
      await peopleDb(tx)
        .selectFrom('people.vacancy')
        .select(['id', 'scorers_needed'])
        .where('id', 'in', vacancyIds)
        .execute()
    ).map((row) => [row.id, row.scorers_needed]),
  );
  const criteria = await readCriteria(tx, vacancyIds);
  const sheets = await readSheets(
    tx,
    candidates.map((candidate) => candidate.id),
  );
  return candidates.flatMap(({ id, vacancy_id: vacancyId }) => {
    if (usedAt(criteria.get(vacancyId) ?? [], 'sift').length === 0) return [];
    const sent = (sheets.get(id) ?? []).filter(
      (sheet) => sheet.step === 'sift' && sheet.sentAt !== null,
    );
    return sent.length < (needed.get(vacancyId) ?? 1) ? [id] : [];
  });
}

export interface Move {
  readonly to: Pick<StageRow, 'id' | 'kind'>;
  readonly reasonId?: string | null;
  readonly note?: string;
}

export type NoticeKind = 'received' | 'moved' | 'interview' | 'offer';

export function moving(deps: PeopleDependencies) {
  const { refuse, now } = helpers(deps);

  /** One candidate held for a change, or the answer a missing record gets. */
  async function hold(tx: Tx, candidateId: string): Promise<CandidateRow> {
    const [row] = await holdCandidates(tx, [candidateId]);
    if (row === undefined) throw deps.notFound();
    if (row.cleared_at !== null) throw refuse('cleared');
    return row;
  }

  /** Of the jobs, those the caller has applied for, whatever became of it. */
  async function appliedFor(
    tx: Tx,
    context: PeopleContext,
    vacancyIds: readonly string[],
  ): Promise<ReadonlySet<string>> {
    const mine = await deps.personFor(tx, context.session.userId);
    if (mine === null || vacancyIds.length === 0) return new Set();
    const rows = await peopleDb(tx)
      .selectFrom('people.candidate')
      .select('vacancy_id')
      .where('person_id', '=', mine)
      .where('vacancy_id', 'in', unique(vacancyIds))
      .execute();
    return new Set(rows.map((row) => row.vacancy_id));
  }

  /**
   * Refuses a member who has applied for the job. They decide nothing about
   * their own application, or about anybody they are up against.
   */
  async function notApplied(
    tx: Tx,
    context: PeopleContext,
    rows: readonly Pick<CandidateRow, 'vacancy_id'>[],
  ): Promise<void> {
    const applied = await appliedFor(
      tx,
      context,
      rows.map((row) => row.vacancy_id),
    );
    if (applied.size > 0) throw refuse('appliedHere');
  }

  /**
   * Emails a candidate that there is news, and nothing of what it is. Only
   * someone who applied on the portal has a page there to read it on.
   */
  async function tell(
    tx: Tx,
    context: PeopleContext,
    candidate: Pick<CandidateRow, 'id' | 'source'>,
    kind: NoticeKind,
  ): Promise<void> {
    if (candidate.source !== 'portal') return;
    if ((await readRules(tx))?.emails_candidates !== true) return;
    const { id } = await peopleDb(tx)
      .insertInto('people.notice')
      .values((eb) => ({ tenant_id: tenant(eb), candidate_id: candidate.id, kind }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await deps.queueNotice(tx, id, {
      requestId: context.requestId,
      membershipId: context.membership.id,
    });
  }

  /** Frees the interview times to come of someone who is no longer in it. */
  async function freeSlots(tx: Tx, by: string, candidateId: string): Promise<void> {
    await peopleDb(tx)
      .updateTable('people.slot')
      .set({ candidate_id: null, booked_at: null, updated_by: by })
      .where('candidate_id', '=', candidateId)
      .where('starts_at', '>', now())
      .execute();
  }

  /** Moves one candidate, with the record of why, and settles what no longer applies to them. */
  async function move(
    tx: Tx,
    context: PeopleContext,
    candidate: CandidateRow,
    { to, reasonId = null, note = '' }: Move,
  ): Promise<void> {
    const db = peopleDb(tx);
    const by = context.membership.id;
    const ends = endedKinds.includes(to.kind);
    try {
      await db
        .updateTable('people.candidate')
        .set({ stage_id: to.id, ended_at: ends ? now() : null, updated_by: by })
        .where('id', '=', candidate.id)
        .execute();
    } catch (error) {
      // They have applied again since, and one person has one open application for a job.
      if (constraintOf(error) === 'candidate_one_open') throw refuse('alreadyIn');
      throw error;
    }
    await db
      .insertInto('people.stage_move')
      .values((eb) => ({
        tenant_id: tenant(eb),
        candidate_id: candidate.id,
        from_stage_id: candidate.stage_id,
        to_stage_id: to.id,
        reason_id: reasonId,
        note,
        created_by: by,
      }))
      .execute();
    if (to.kind !== 'unsuccessful' && to.kind !== 'withdrawn') return;
    await freeSlots(tx, by, candidate.id);
    const offers = await db
      .updateTable('people.offer')
      .set({ status: 'withdrawn', answered_at: null, updated_by: by })
      .where('candidate_id', '=', candidate.id)
      .where('status', 'in', ['made', 'accepted'])
      .returning('id')
      .execute();
    for (const { id } of offers) {
      await context.audit.record({ action: 'people.offer.withdrawn', entityId: id });
    }
  }

  return { hold, appliedFor, notApplied, move, tell };
}
