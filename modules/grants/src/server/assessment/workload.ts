// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reviewer workload and moderation (issue 182), for staff who assign
// reviews. Every assignment on a submission still submitted counts, by
// reviewer and round; one still open past its stage's review date is
// overdue, counted from today in the funder's time zone. The comparison
// takes each submitted review of a submission someone else also reviewed at
// the same stage, and measures how far it sits from the others' mean, as a
// percentage of the rubric's scale so different rubrics compare. A
// conflicted assignment counts toward nothing but its own column. Submissions
// whose scores are kept from the reader are left out of the comparison.

import type { ReviewerLoad, ReviewerWorkload } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { namesOf } from './names.ts';
import { assessmentDb } from './tables.ts';
import { weightedTotal } from './totals.ts';
import type { WithheldScores } from './withheld.ts';

type Extra = {
  'app.tenant': { id: string; timezone: string };
  'grants.round': { id: string; programme_id: string; title: string };
  'grants.programme': { id: string; title: string };
};

const DAY_MS = 86_400_000;

/** Today's date where the funder is. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

interface Row {
  id: string;
  application_id: string;
  reviewer_membership_id: string;
  round_id: string;
  round_title: string;
  programme_title: string;
  stage_id: string;
  status: string;
  due_on: string | null;
}

/** Each submitted review's weighted total in hundredths, and each stage's scale width. */
async function scored(tx: Tx, rows: readonly Row[]) {
  const ids = rows.filter((row) => row.status === 'submitted').map((row) => row.id);
  const totals = new Map<string, number>();
  const scales = new Map<string, number>();
  if (ids.length === 0) return { totals, scales };
  const scores = await assessmentDb(tx)
    .selectFrom('grants.score as s')
    .innerJoin('grants.rubric_criterion as c', 'c.id', 's.criterion_id')
    .select(['s.assignment_id', 's.stage_id', 's.score', 'c.weight', 'c.scale_min', 'c.scale_max'])
    .where('s.assignment_id', 'in', ids)
    .execute();
  const byAssignment = new Map<string, { weight: number; score: number }[]>();
  for (const row of scores) {
    byAssignment.set(row.assignment_id, [
      ...(byAssignment.get(row.assignment_id) ?? []),
      { weight: row.weight, score: row.score },
    ]);
    const width = row.scale_max - row.scale_min;
    scales.set(row.stage_id, Math.max(scales.get(row.stage_id) ?? 0, width));
  }
  for (const [id, list] of byAssignment) totals.set(id, weightedTotal(list));
  return { totals, scales };
}

export async function reviewerWorkload(
  tx: Tx,
  filter: { readonly programmeId?: string | undefined },
  kept: WithheldScores,
): Promise<ReviewerWorkload> {
  const db = assessmentDb(tx).$extendTables<Extra>();
  const tenant = await db.selectFrom('app.tenant').select('timezone').executeTakeFirst();
  const today = todayIn(tenant?.timezone ?? 'Europe/London');

  let select = db
    .selectFrom('grants.assignment as a')
    .innerJoin('grants.application as p', 'p.id', 'a.application_id')
    .innerJoin('grants.stage as s', 's.id', 'a.stage_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as g', 'g.id', 'r.programme_id')
    .leftJoin('grants.decision as d', (join) =>
      join.onRef('d.application_id', '=', 'p.id').on('d.released_at', 'is not', null),
    )
    .select((eb) => [
      'a.id',
      'a.application_id',
      'a.reviewer_membership_id',
      'a.round_id',
      'r.title as round_title',
      'g.title as programme_title',
      'a.stage_id',
      'a.status',
      eb.cast<string | null>('s.reviews_due_on', 'text').as('due_on'),
    ])
    .where('p.status', '=', 'submitted')
    // One still open when the applicant was told the decision is closed.
    .where((eb) => eb.or([eb('a.status', '<>', 'assigned'), eb('d.id', 'is', null)]));
  if (filter.programmeId !== undefined) {
    select = select.where('r.programme_id', '=', filter.programmeId);
  }
  const rows: Row[] = await select.execute();
  const { totals, scales } = await scored(tx, rows);

  // Others' totals at each submission and stage, to compare each review with.
  const atSubmission = new Map<string, Row[]>();
  const leftOut = new Set<string>();
  for (const row of rows) {
    if (row.status !== 'submitted' || !totals.has(row.id)) continue;
    const key = `${row.application_id}:${row.stage_id}`;
    if (kept.at(row.application_id, row.stage_id) !== undefined) {
      leftOut.add(key);
      continue;
    }
    atSubmission.set(key, [...(atSubmission.get(key) ?? []), row]);
  }

  const byReviewer = new Map<string, Row[]>();
  for (const row of rows) {
    byReviewer.set(row.reviewer_membership_id, [
      ...(byReviewer.get(row.reviewer_membership_id) ?? []),
      row,
    ]);
  }
  const names = await namesOf(tx, [...byReviewer.keys()]);
  const isOverdue = (row: Row) =>
    row.status === 'assigned' && row.due_on !== null && row.due_on < today;

  const reviewers = [...byReviewer].map(([membershipId, own]): ReviewerLoad => {
    const live = own.filter((row) => row.status !== 'conflicted');
    const overdue = live.filter(isOverdue);
    const oldest = overdue
      .map((row) => row.due_on ?? today)
      .sort()
      .at(0);

    const gaps: number[] = [];
    for (const row of live) {
      const mine = totals.get(row.id);
      const scale = scales.get(row.stage_id) ?? 0;
      if (mine === undefined || scale <= 0) continue;
      const others = (atSubmission.get(`${row.application_id}:${row.stage_id}`) ?? []).filter(
        (other) => other.reviewer_membership_id !== membershipId,
      );
      if (others.length === 0) continue;
      const theirs =
        others.reduce((sum, other) => sum + (totals.get(other.id) ?? 0), 0) / others.length;
      gaps.push(((mine - theirs) / 100 / scale) * 100);
    }

    const roundIds = [...new Set(live.map((row) => row.round_id))];
    return {
      reviewer: { membershipId, name: names.get(membershipId) ?? null },
      assigned: live.length,
      submitted: live.filter((row) => row.status === 'submitted').length,
      open: live.filter((row) => row.status === 'assigned').length,
      overdue: overdue.length,
      conflicted: own.length - live.length,
      oldestOverdueDays: oldest === undefined ? null : daysBetween(oldest, today),
      rounds: roundIds.map((roundId) => {
        const inRound = live.filter((row) => row.round_id === roundId);
        const due = inRound
          .filter((row) => row.status === 'assigned' && row.due_on !== null)
          .map((row) => row.due_on ?? '')
          .sort()
          .at(0);
        return {
          roundId,
          roundTitle: inRound[0]?.round_title ?? '',
          programmeTitle: inRound[0]?.programme_title ?? '',
          assigned: inRound.length,
          submitted: inRound.filter((row) => row.status === 'submitted').length,
          overdue: inRound.filter(isOverdue).length,
          dueOn: due ?? null,
        };
      }),
      compared: gaps.length,
      difference:
        gaps.length === 0
          ? null
          : Math.round(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length),
    };
  });

  reviewers.sort(
    (a, b) =>
      b.overdue - a.overdue ||
      b.open - a.open ||
      (a.reviewer.name ?? '').localeCompare(b.reviewer.name ?? '') ||
      a.reviewer.membershipId.localeCompare(b.reviewer.membershipId),
  );
  return { reviewers, today, ...(leftOut.size === 0 ? {} : { leftOut: leftOut.size }) };
}
