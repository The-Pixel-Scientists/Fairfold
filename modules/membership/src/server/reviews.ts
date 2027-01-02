// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reviews of a sample of members' professional development. The sample is
// drawn at random from everyone a year's review could cover, with the seed
// kept so anyone can draw it again. Members send their record, and a person
// reads each one and decides. Fairfold never marks a record as met.

import { drawSample, randomSeed } from '@pixel-scientists/db';
import { addMonths } from '@pixel-scientists/domain/platform';

import type {
  DecideReview,
  Review,
  ReviewInput,
  ReviewList,
  ReviewPoolInput,
  ReviewStatus,
  ReviewSummary,
} from '../contracts/index.ts';
import { billing } from './billing.ts';
import {
  helpers,
  isoOrNull,
  membershipDb,
  tenant,
  type Args,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { doneIn, type Year } from './development-reads.ts';
import { memberReads } from './rows.ts';
import { pointedOutIn, sentBackOf } from './sent-back.ts';
import { gradesById, readRules, type RulesRow } from './settings.ts';
import { developmentYearFrom } from './terms.ts';

export interface OnReview<P = object> {
  readonly params: { reviewId: string } & P;
}

/** How a sample is drawn, which a stored review names. */
const METHOD = 'sha256_rank_v1';

/** Still with the member or with staff, and so not decided. */
const UNDECIDED: readonly ReviewStatus[] = ['asked', 'sent', 'returned'];

/**
 * When the decision on one member in a review last changed, for refusing one
 * made from an older copy of it (ADR 0089). It locks in the order the
 * decision does.
 */
export async function reviewDecisionChange(
  tx: Tx,
  reviewId: string,
  memberId: string,
): Promise<Date | null> {
  const db = membershipDb(tx);
  await db
    .selectFrom('membership.review')
    .select('id')
    .where('id', '=', reviewId)
    .forUpdate()
    .execute();
  await db
    .selectFrom('membership.member')
    .select('id')
    .where('id', '=', memberId)
    .forUpdate()
    .execute();
  const row = await db
    .selectFrom('membership.review_member')
    .select('updated_at')
    .where('review_id', '=', reviewId)
    .where('member_id', '=', memberId)
    .forUpdate()
    .executeTakeFirst();
  return row?.updated_at ?? null;
}

export function reviewHandlers(deps: MembershipDependencies) {
  const { refuse, field, now, today: todayFor } = helpers(deps);
  const reads = memberReads(deps);
  const bills = billing(deps);

  async function rulesFor(tx: Tx): Promise<RulesRow> {
    const rules = await bills.rulesNow(tx);
    if (!rules.development) throw refuse('noDevelopment');
    return rules;
  }

  const reviewRows = (tx: Tx) =>
    membershipDb(tx)
      .selectFrom('membership.review as r')
      .leftJoinLateral(
        (eb) =>
          eb
            .selectFrom('membership.review_member as rm')
            .select((own) => {
              const having = (...statuses: ReviewStatus[]) =>
                own.fn.countAll<string>().filterWhere('rm.status', 'in', statuses);
              return [
                own.fn.countAll<string>().as('sampled'),
                having('asked', 'returned').as('waiting'),
                having('sent').as('to_check'),
                having('met').as('met'),
                having('not_met').as('not_met'),
                having('excused').as('excused'),
              ];
            })
            .whereRef('rm.review_id', '=', 'r.id')
            .as('n'),
        (join) => join.onTrue(),
      )
      .select((eb) => [
        'r.id',
        'r.title',
        'r.words',
        'r.grade_ids',
        'r.skip_years',
        'r.method',
        'r.seed',
        'r.requested',
        'r.population',
        'r.closed_at',
        'r.created_at',
        eb.cast<string>('r.starts_on', 'text').as('starts_on'),
        eb.cast<string>('r.ends_on', 'text').as('ends_on'),
        eb.cast<string>('r.reply_by', 'text').as('reply_by'),
        'n.sampled',
        'n.waiting',
        'n.to_check',
        'n.met',
        'n.not_met',
        'n.excused',
      ]);

  type ReviewRow = Awaited<ReturnType<ReturnType<typeof reviewRows>['executeTakeFirstOrThrow']>>;

  const toSummary = (row: ReviewRow): ReviewSummary => ({
    id: row.id,
    title: row.title,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    replyBy: row.reply_by,
    closed: row.closed_at !== null,
    sampled: Number(row.sampled),
    waiting: Number(row.waiting),
    toCheck: Number(row.to_check),
    met: Number(row.met),
    notMet: Number(row.not_met),
    excused: Number(row.excused),
  });

  async function toReview(tx: Tx, reviewId: string): Promise<Review> {
    const db = membershipDb(tx);
    const row = await reviewRows(tx).where('r.id', '=', reviewId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const members = await db
      .selectFrom('membership.review_member as rm')
      .innerJoin('membership.member as m', 'm.id', 'rm.member_id')
      .select([
        'rm.id',
        'rm.member_id',
        'm.grade_id',
        'rm.rank',
        'rm.status',
        'rm.sent_at',
        'rm.answer',
        'rm.note',
        'rm.decided_at',
        'rm.decided_by',
        'rm.updated_at',
      ])
      .where('rm.review_id', '=', reviewId)
      .orderBy('rm.rank')
      .execute();
    const ids = members.map((member) => member.member_id);
    const labels = await reads.labels(tx, ids);
    const year = { startsOn: row.starts_on, endsOn: row.ends_on };
    const done = await doneIn(tx, ids, year);
    const files = await filesIn(tx, ids, year);
    const staff = await deps.memberNames(
      tx,
      members.flatMap((member) => member.decided_by ?? []),
    );
    const grades = await gradesById(tx);
    const unit = (await readRules(tx))?.development_unit ?? '';
    const sent = members.filter((member) => member.status === 'sent');
    const sentBack = await sentBackOf(tx, sent, { since: row.created_at, year, unit });
    const pointedOut = await pointedOutIn(
      tx,
      sent.map((member) => member.member_id),
      year,
      unit,
    );
    return {
      ...toSummary(row),
      words: row.words,
      grades: row.grade_ids.flatMap((id) => grades.get(id)?.name ?? []),
      skipYears: row.skip_years,
      method: row.method,
      seed: row.seed,
      requested: row.requested,
      population: row.population,
      unit,
      members: members.map((member) => ({
        id: member.id,
        member: labels.get(member.member_id) ?? reads.unknown(member.member_id),
        rank: member.rank,
        status: member.status as ReviewStatus,
        sentAt: isoOrNull(member.sent_at),
        done: done.get(member.member_id) ?? 0,
        target: grades.get(member.grade_id)?.developmentTarget ?? null,
        files: files.get(member.member_id) ?? 0,
        answer: member.answer,
        note: member.note,
        decidedBy: member.decided_by === null ? null : (staff.get(member.decided_by) ?? null),
        decidedAt: isoOrNull(member.decided_at),
        sentBack: sentBack.get(member.id) ?? null,
        pointedOut: pointedOut.get(member.member_id) ?? [],
        updatedAt: member.updated_at.toISOString(),
      })),
    };
  }

  /** How many files each member keeps with a year's activity. */
  async function filesIn(
    tx: Tx,
    memberIds: readonly string[],
    year: Year,
  ): Promise<ReadonlyMap<string, number>> {
    if (memberIds.length === 0) return new Map();
    const rows = await membershipDb(tx)
      .selectFrom('membership.evidence as e')
      .innerJoin('membership.activity as a', 'a.id', 'e.activity_id')
      .select((eb) => ['a.member_id', eb.fn.countAll<string>().as('n')])
      .where('a.member_id', 'in', [...memberIds])
      .where('a.done_on', '>=', year.startsOn)
      .where('a.done_on', '<=', year.endsOn)
      .groupBy('a.member_id')
      .execute();
    return new Map(rows.map((row) => [row.member_id, Number(row.n)]));
  }

  async function listDevelopmentReviews({ tx }: Args<unknown>): Promise<ReviewList> {
    const rows = await reviewRows(tx)
      .orderBy('r.created_at', 'desc')
      .orderBy('r.id')
      .limit(200)
      .execute();
    return { reviews: rows.map(toSummary) };
  }

  /** Everyone a review could draw: members in its grades by the end of its year. */
  async function pool(
    tx: Tx,
    { gradeIds, skipYears }: Pick<ReviewPoolInput, 'gradeIds' | 'skipYears'>,
    year: Year,
  ): Promise<string[]> {
    const grades = await gradesById(tx);
    if (gradeIds.some((id) => !grades.has(id))) throw field('gradeIds', 'gradeGone');
    const chosen =
      gradeIds.length > 0
        ? gradeIds
        : [...grades.values()]
            .filter((grade) => grade.developmentTarget !== null)
            .map((grade) => grade.id);
    if (chosen.length === 0) return [];
    let query = membershipDb(tx)
      .selectFrom('membership.member as m')
      .select('m.id')
      .where('m.person_id', 'is not', null)
      .where('m.status', '=', 'member')
      .where('m.joined_on', '<=', year.endsOn)
      .where('m.grade_id', 'in', chosen);
    if (skipYears > 0) {
      const since = addMonths(year.startsOn, -12 * skipYears);
      query = query.where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('membership.review_member as rm')
              .innerJoin('membership.review as r', 'r.id', 'rm.review_id')
              .select('rm.id')
              .whereRef('rm.member_id', '=', 'm.id')
              .where('r.starts_on', '>=', since)
              .where('r.starts_on', '<=', year.startsOn),
          ),
        ),
      );
    }
    return (await query.execute()).map((row) => row.id);
  }

  async function countReviewPool({
    tx,
    input,
  }: Args<{ body: ReviewPoolInput }>): Promise<{ members: number }> {
    const rules = await rulesFor(tx);
    const year = developmentYearFrom(input.body.year, rules.development_month);
    return { members: (await pool(tx, input.body, year)).length };
  }

  async function drawDevelopmentReview({
    tx,
    context,
    input,
  }: Args<{ body: ReviewInput }>): Promise<Review> {
    const { body } = input;
    const db = membershipDb(tx);
    const by = context.membership.id;
    const rules = await rulesFor(tx);
    const year = developmentYearFrom(body.year, rules.development_month);
    if (body.replyBy < (await todayFor(tx))) throw field('replyBy', 'replyPast');
    const from = await pool(tx, body, year);
    if (from.length === 0) throw refuse('noPool');
    const seed = randomSeed();
    const { id } = await db
      .insertInto('membership.review')
      .values((eb) => ({
        tenant_id: tenant(eb),
        title: body.title,
        starts_on: year.startsOn,
        ends_on: year.endsOn,
        grade_ids: body.gradeIds,
        skip_years: body.skipYears,
        method: METHOD,
        seed,
        requested: body.size,
        population: from.length,
        words: body.words,
        reply_by: body.replyBy,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    const drawn = await drawSample(seed, from, body.size);
    await db
      .insertInto('membership.review_member')
      .values((eb) =>
        drawn.map((memberId, at) => ({
          tenant_id: tenant(eb),
          review_id: id,
          member_id: memberId,
          rank: at + 1,
          created_by: by,
          updated_by: by,
        })),
      )
      .execute();
    await context.audit.record({
      action: 'membership.review.drawn',
      entityId: id,
      changes: {
        'membership.review.requested': { before: null, after: body.size },
        'membership.review.population': { before: null, after: from.length },
      },
    });
    for (const member of await reads.holdAll(tx, drawn)) {
      await bills.tell(tx, context, member, 'development');
    }
    return toReview(tx, id);
  }

  const getDevelopmentReview = ({ tx, input }: Args<OnReview>): Promise<Review> =>
    toReview(tx, input.params.reviewId);

  /** A review held while it is changed, and still open. */
  async function holdOpen(tx: Tx, reviewId: string): Promise<void> {
    const row = await membershipDb(tx)
      .selectFrom('membership.review')
      .select('closed_at')
      .where('id', '=', reviewId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.closed_at !== null) throw refuse('reviewClosed');
  }

  async function decideDevelopmentReview({
    tx,
    context,
    input,
  }: Args<OnReview<{ memberId: string }> & { body: DecideReview }>): Promise<Review> {
    const { reviewId, memberId } = input.params;
    const { outcome, answer, note } = input.body;
    const db = membershipDb(tx);
    await holdOpen(tx, reviewId);
    // The member first, as everywhere else, so that one sending their record waits and does not lock.
    const member = await reads.hold(tx, memberId);
    const row = await db
      .selectFrom('membership.review_member')
      .select(['id', 'status', 'sent_at'])
      .where('review_id', '=', reviewId)
      .where('member_id', '=', memberId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (member.person_id === (await deps.personFor(tx, context.session.userId))) {
      throw refuse('ownApplication');
    }
    if (outcome !== 'excused' && row.sent_at === null) throw refuse('notSent');
    const decided = outcome !== 'returned';
    await db
      .updateTable('membership.review_member')
      .set({
        status: outcome,
        answer,
        note,
        decided_at: decided ? now() : null,
        decided_by: decided ? context.membership.id : null,
        updated_by: context.membership.id,
      })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'membership.review_member.decided',
      entityId: row.id,
      changes: { 'membership.review_member.status': { before: row.status, after: outcome } },
    });
    await bills.tell(tx, context, member, 'development');
    return toReview(tx, reviewId);
  }

  async function closeDevelopmentReview({ tx, context, input }: Args<OnReview>): Promise<Review> {
    const { reviewId } = input.params;
    const db = membershipDb(tx);
    await holdOpen(tx, reviewId);
    const waiting = await db
      .selectFrom('membership.review_member')
      .select('id')
      .where('review_id', '=', reviewId)
      .where('status', 'in', [...UNDECIDED])
      .limit(1)
      .executeTakeFirst();
    if (waiting !== undefined) throw refuse('reviewOpen');
    await db
      .updateTable('membership.review')
      .set({ closed_at: now(), updated_by: context.membership.id })
      .where('id', '=', reviewId)
      .execute();
    await context.audit.record({ action: 'membership.review.closed', entityId: reviewId });
    return toReview(tx, reviewId);
  }

  return {
    handlers: {
      listDevelopmentReviews,
      countReviewPool,
      drawDevelopmentReview,
      getDevelopmentReview,
      decideDevelopmentReview,
      closeDevelopmentReview,
    },
  };
}
