// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading a member's professional development: what they planned for a year,
// what they logged, the evidence with it, and how it adds up against what
// their grade asks for. The target is a figure to compare with. A person
// decides whether a year is enough.

import type { FileType, FileView } from '@pixel-scientists/domain/files';

import type { DevelopmentYear, ReviewStatus } from '../contracts/index.ts';
import { iso, membershipDb, unique, type Tx } from './context.ts';
import type { MemberRow } from './rows.ts';
import { gradesById, readLists, type RulesRow } from './settings.ts';

/** The first and last day of a development year. */
export interface Year {
  readonly startsOn: string;
  readonly endsOn: string;
}

/** What each member logged between two days, in the organisation's own unit. */
export async function doneIn(
  tx: Tx,
  memberIds: readonly string[],
  { startsOn, endsOn }: Year,
): Promise<ReadonlyMap<string, number>> {
  if (memberIds.length === 0) return new Map();
  const rows = await membershipDb(tx)
    .selectFrom('membership.activity')
    .select((eb) => ['member_id', eb.fn.sum<string>('amount').as('done')])
    .where('member_id', 'in', unique(memberIds))
    .where('done_on', '>=', startsOn)
    .where('done_on', '<=', endsOn)
    .groupBy('member_id')
    .execute();
  return new Map(rows.map((row) => [row.member_id, Number(row.done)]));
}

/** The files kept as evidence, by the activity each is with. */
export async function evidenceOf(
  tx: Tx,
  activityIds: readonly string[],
): Promise<ReadonlyMap<string, FileView[]>> {
  if (activityIds.length === 0) return new Map();
  const rows = await membershipDb(tx)
    .selectFrom('membership.evidence as e')
    .innerJoin('app.file as f', 'f.id', 'e.file_id')
    .select(['e.activity_id', 'f.id', 'f.name', 'f.content_type', 'f.size_bytes', 'f.created_at'])
    .where('e.activity_id', 'in', unique(activityIds))
    .orderBy('f.created_at')
    .orderBy('f.id')
    .execute();
  const found = new Map<string, FileView[]>();
  for (const row of rows) {
    found.set(row.activity_id, [
      ...(found.get(row.activity_id) ?? []),
      {
        id: row.id,
        name: row.name,
        type: row.content_type as FileType,
        bytes: Number(row.size_bytes),
        uploadedAt: iso(row.created_at),
      },
    ]);
  }
  return found;
}

/** One member's plan for a year, which they have only once they have written in it. */
export const planFor = (tx: Tx, memberId: string, year: Year) =>
  membershipDb(tx)
    .selectFrom('membership.plan')
    .select(['id', 'aims', 'looking_back', 'updated_at'])
    .where('member_id', '=', memberId)
    .where('starts_on', '=', year.startsOn)
    .executeTakeFirst();

/** Everything one member recorded for a year. */
export async function yearFor(
  tx: Tx,
  member: Pick<MemberRow, 'id' | 'grade_id'>,
  year: Year,
  rules: Pick<RulesRow, 'development_unit'>,
): Promise<DevelopmentYear> {
  const db = membershipDb(tx);
  const plan = await planFor(tx, member.id, year);
  const goals =
    plan === undefined
      ? []
      : await db
          .selectFrom('membership.goal')
          .select((eb) => [
            'id',
            'words',
            'how',
            'came_of_it',
            'updated_at',
            eb.cast<string | null>('due_on', 'text').as('due_on'),
            eb.cast<string | null>('done_on', 'text').as('done_on'),
          ])
          .where('plan_id', '=', plan.id)
          .orderBy('created_at')
          .orderBy('id')
          .execute();
  const rows = await db
    .selectFrom('membership.activity')
    .select((eb) => [
      'id',
      'kind_id',
      'title',
      'amount',
      'learned',
      'goal_id',
      'booking_id',
      'updated_at',
      eb.cast<string>('done_on', 'text').as('done_on'),
    ])
    .where('member_id', '=', member.id)
    .where('done_on', '>=', year.startsOn)
    .where('done_on', '<=', year.endsOn)
    .orderBy('done_on', 'desc')
    .orderBy('id')
    .execute();
  const names = new Map((await readLists(tx)).map((item) => [item.id, item.name]));
  const files = await evidenceOf(
    tx,
    rows.map((row) => row.id),
  );
  const byKind = new Map<string, number>();
  for (const row of rows) {
    byKind.set(row.kind_id, (byKind.get(row.kind_id) ?? 0) + Number(row.amount));
  }
  const done = rows.reduce((sum, row) => sum + Number(row.amount), 0);
  return {
    ...year,
    unit: rules.development_unit,
    done: tidy(done),
    target: (await gradesById(tx)).get(member.grade_id)?.developmentTarget ?? null,
    byKind: [...byKind]
      .map(([id, amount]) => ({ kind: names.get(id) ?? '', amount: tidy(amount) }))
      .sort((a, b) => b.amount - a.amount || a.kind.localeCompare(b.kind)),
    plan:
      plan === undefined
        ? null
        : {
            aims: plan.aims,
            lookingBack: plan.looking_back,
            goals: goals.map((goal) => ({
              id: goal.id,
              words: goal.words,
              how: goal.how,
              dueOn: goal.due_on,
              doneOn: goal.done_on,
              cameOfIt: goal.came_of_it,
              updatedAt: iso(goal.updated_at),
            })),
            updatedAt: iso(plan.updated_at),
          },
    activities: rows.map((row) => ({
      id: row.id,
      doneOn: row.done_on,
      kind: { id: row.kind_id, name: names.get(row.kind_id) ?? '' },
      title: row.title,
      amount: Number(row.amount),
      learned: row.learned,
      goalId: row.goal_id,
      fromEvent: row.booking_id !== null,
      files: files.get(row.id) ?? [],
      updatedAt: iso(row.updated_at),
    })),
  };
}

/** Two decimal places, which is all that is stored, without the dust of adding them up. */
const tidy = (amount: number): number => Math.round(amount * 100) / 100;

/** A member's part in each review of a year, newest first. */
export async function reviewsOf(tx: Tx, memberId: string) {
  const rows = await membershipDb(tx)
    .selectFrom('membership.review_member as rm')
    .innerJoin('membership.review as r', 'r.id', 'rm.review_id')
    .select((eb) => [
      'r.id',
      'r.title',
      'r.words',
      'r.closed_at',
      'rm.id as review_member_id',
      'rm.status',
      'rm.answer',
      eb.cast<string>('r.reply_by', 'text').as('reply_by'),
      eb.cast<string>('r.starts_on', 'text').as('starts_on'),
    ])
    .where('rm.member_id', '=', memberId)
    .orderBy('r.created_at', 'desc')
    .execute();
  return rows.map((row) => ({ ...row, status: row.status as ReviewStatus }));
}

export type OwnReview = Awaited<ReturnType<typeof reviewsOf>>[number];
