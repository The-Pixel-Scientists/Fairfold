// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading programme set-up rows as the contracts answer them. Row-level
// security keeps every query inside the caller's tenant, so a row of another
// tenant is simply not there.

import { currencyOf } from '@pixel-scientists/domain/platform';
import {
  defaultEmailTemplates,
  outcomeIds,
  type Criterion,
  type ReviewQuestion,
  type EmailTemplates,
  type Outcome,
  type Round,
  type Stage,
} from '../../contracts/index.ts';
import { grantsDb, type GrantsDb, type Tx } from './tables.ts';
import { localAt } from './time.ts';

const selectRounds = (db: GrantsDb) =>
  db
    .selectFrom('grants.round')
    .select([
      'id',
      'programme_id',
      'title',
      'opens_at',
      'closes_at',
      'timezone',
      'currency',
      'budget_minor',
      'award_min_minor',
      'award_max_minor',
      'late_policy',
      'report_due_soon_days',
      'report_escalate_after_days',
      'budget_request',
      'countries_request',
      'updated_at',
    ]);

type RoundRow = Awaited<ReturnType<ReturnType<typeof selectRounds>['execute']>>[number];

const money = (amountMinor: string, currency: string) => ({
  amountMinor: Number(amountMinor),
  currency: currencyOf(currency),
});

/** The round with its times as the wall clock of the zone it was saved in. */
export function toRound(row: RoundRow): Round {
  return {
    id: row.id,
    programmeId: row.programme_id,
    title: row.title,
    opensAt: localAt(row.timezone, row.opens_at),
    closesAt: localAt(row.timezone, row.closes_at),
    timeZone: row.timezone,
    budget: money(row.budget_minor, row.currency),
    awardMinimum: money(row.award_min_minor, row.currency),
    awardMaximum: money(row.award_max_minor, row.currency),
    latePolicy: row.late_policy,
    reportDueSoonDays: row.report_due_soon_days,
    reportEscalateAfterDays: row.report_escalate_after_days,
    budgetRequest: row.budget_request,
    countriesRequest: row.countries_request,
    updatedAt: row.updated_at.toISOString(),
  };
}

/** How many applications to a round, or to any round of a programme, are started and not sent. Staff see no more of them. */
export async function draftsStarted(
  tx: Tx,
  of: { readonly roundId: string } | { readonly programmeId: string },
): Promise<{ draftsStarted?: number }> {
  const query = grantsDb(tx)
    .$extendTables<{ 'grants.application': { round_id: string; status: string } }>()
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .select((eb) => eb.fn.countAll<string>().as('drafts'))
    .where('a.status', '=', 'draft');
  const { drafts } = await (
    'roundId' in of
      ? query.where('r.id', '=', of.roundId)
      : query.where('r.programme_id', '=', of.programmeId)
  ).executeTakeFirstOrThrow();
  return Number(drafts) === 0 ? {} : { draftsStarted: Number(drafts) };
}

/** The rounds of one programme, or of every programme, the latest opening first. */
export async function readRounds(tx: Tx, programmeId?: string): Promise<Round[]> {
  const query = selectRounds(grantsDb(tx)).orderBy('opens_at', 'desc').orderBy('id');
  const rows = await (
    programmeId === undefined ? query : query.where('programme_id', '=', programmeId)
  ).execute();
  return rows.map(toRound);
}

/** Whether the programme is there for the caller, locked for the rest of the request when asked. */
export async function programmeExists(tx: Tx, programmeId: string, lock = false): Promise<boolean> {
  const query = grantsDb(tx)
    .selectFrom('grants.programme')
    .select('id')
    .where('id', '=', programmeId);
  return (await (lock ? query.forUpdate() : query).executeTakeFirst()) !== undefined;
}

/** Every programme the caller's tenant has, by title: for a module that lets a member choose one, such as impact. */
export async function programmeTitles(tx: Tx): Promise<{ id: string; title: string }[]> {
  return grantsDb(tx)
    .selectFrom('grants.programme')
    .select(['id', 'title'])
    .orderBy((eb) => eb.fn('lower', ['title']))
    .orderBy('id')
    .execute();
}

export async function readRound(tx: Tx, roundId: string, lock = false): Promise<Round | undefined> {
  const query = selectRounds(grantsDb(tx)).where('id', '=', roundId);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
  return row === undefined ? undefined : toRound(row);
}

/** A round's stages in order, each with its criteria in order. */
export async function readStages(tx: Tx, roundId: string): Promise<Stage[]> {
  const db = grantsDb(tx);
  const stages = await db
    .selectFrom('grants.stage')
    .select((eb) => [
      'id',
      'name',
      'position',
      'review_kind',
      'adjust_scores',
      'updated_at',
      eb.cast<string | null>('reviews_due_on', 'text').as('reviews_due_on'),
    ])
    .where('round_id', '=', roundId)
    .orderBy('position')
    .execute();
  const ids = stages.map((stage) => stage.id);
  const criteria = await readCriteria(tx, ids);
  const questions = await readQuestions(tx, ids);
  const names = await reviewKindNames(tx);
  const scored = await scoredReviews(tx, ids);
  return stages.map(({ review_kind, reviews_due_on, adjust_scores, updated_at, ...stage }) => ({
    ...stage,
    updatedAt: updated_at.toISOString(),
    ...(scored.has(stage.id) ? { scoredReviews: scored.get(stage.id) } : {}),
    ...(adjust_scores ? { adjustScores: true } : {}),
    reviewKind: review_kind,
    reviewKindName: names.get(review_kind) ?? null,
    reviewsDueOn: reviews_due_on,
    criteria: criteria.get(stage.id) ?? [],
    questions: questions.get(stage.id) ?? [],
  }));
}

/** How many reviews have a score saved, submitted or not, at each of the stages that has any. */
async function scoredReviews(tx: Tx, stageIds: readonly string[]): Promise<Map<string, number>> {
  if (stageIds.length === 0) return new Map();
  const rows = await grantsDb(tx)
    .selectFrom('grants.assignment as a')
    .select(['a.stage_id', (eb) => eb.fn.countAll<string>().as('scored')])
    .where('a.stage_id', 'in', stageIds)
    .where((eb) =>
      eb.or([
        eb('a.status', '=', 'submitted'),
        eb.exists(
          eb
            .selectFrom('grants.score as s')
            .select('s.id')
            .whereRef('s.assignment_id', '=', 'a.id'),
        ),
      ]),
    )
    .groupBy('a.stage_id')
    .execute();
  return new Map(rows.map((row) => [row.stage_id, Number(row.scored)]));
}

/** The questions answered in words of the stages, in order, by stage. */
export async function readQuestions(
  tx: Tx,
  stageIds: readonly string[],
): Promise<Map<string, ReviewQuestion[]>> {
  const byStage = new Map<string, ReviewQuestion[]>();
  if (stageIds.length === 0) return byStage;
  const rows = await grantsDb(tx)
    .selectFrom('grants.review_question')
    .select(['id', 'stage_id', 'label', 'guidance', 'required'])
    .where('stage_id', 'in', stageIds)
    .orderBy('position')
    .execute();
  for (const { stage_id, ...question } of rows) {
    byStage.set(stage_id, [...(byStage.get(stage_id) ?? []), question]);
  }
  return byStage;
}

/** The names the funder gave its own kinds of review, by key. */
export async function reviewKindNames(tx: Tx): Promise<Map<string, string>> {
  const rows = await grantsDb(tx)
    .selectFrom('grants.review_kind')
    .select(['key', 'name'])
    .execute();
  return new Map(rows.map(({ key, name }) => [key, name]));
}

/** The criteria of the stages, in order, by stage. */
export async function readCriteria(
  tx: Tx,
  stageIds: readonly string[],
): Promise<Map<string, Criterion[]>> {
  const byStage = new Map<string, Criterion[]>();
  if (stageIds.length === 0) return byStage;
  const rows = await grantsDb(tx)
    .selectFrom('grants.rubric_criterion')
    .select([
      'id',
      'stage_id',
      'label',
      'guidance',
      'weight',
      'scale_min',
      'scale_max',
      'score_words',
    ])
    .where('stage_id', 'in', stageIds)
    .orderBy('position')
    .execute();
  for (const { stage_id, scale_min, scale_max, score_words, ...criterion } of rows) {
    byStage.set(stage_id, [
      ...(byStage.get(stage_id) ?? []),
      {
        ...criterion,
        scaleMin: scale_min,
        scaleMax: scale_max,
        ...(score_words.length === 0 ? {} : { scoreWords: score_words }),
      },
    ]);
  }
  return byStage;
}

/**
 * The latest version of each outcome's template. A programme that has none
 * yet reads as the defaults at version 0, and its first save is version 1.
 */
export async function readTemplates(tx: Tx, programmeId: string): Promise<EmailTemplates> {
  const rows = await grantsDb(tx)
    .selectFrom('grants.email_template_version')
    .select(['id', 'outcome', 'subject', 'body', 'version', 'created_at'])
    .distinctOn('outcome')
    .where('programme_id', '=', programmeId)
    .orderBy('outcome')
    .orderBy('version', 'desc')
    .execute();
  const latest = new Map(
    rows.map(({ outcome, created_at, ...template }) => [outcome, { template, at: created_at }]),
  );
  const template = (outcome: Outcome) =>
    latest.get(outcome)?.template ?? { id: null, ...defaultEmailTemplates[outcome], version: 0 };
  // The table holds the wording of a round's reminders too, which is saved apart from these.
  const saved = outcomeIds.flatMap((outcome) => latest.get(outcome)?.at ?? []);
  return {
    accepted: template('accepted'),
    waitlisted: template('waitlisted'),
    declined: template('declined'),
    updatedAt:
      saved.length === 0
        ? null
        : new Date(Math.max(...saved.map((at) => at.getTime()))).toISOString(),
  };
}
