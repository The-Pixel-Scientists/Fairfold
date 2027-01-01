// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The risk register's handlers (#394, ADR 0069). A risk's likelihood and
// impact change only by a review, which adds a rating and never replaces
// one, so the picture of a past month end is worked out from the ratings
// and the levels as they stood. Audit events name the wording that changed, never the
// wording.

import { NAME_WITHHELD, withholdsNames, type OutsideCaller } from '@pixel-scientists/domain/api';
import { LANGUAGE, todayIn } from '@pixel-scientists/domain/platform';
import {
  addMonths,
  governanceMessages,
  governanceRefusals,
  riskBand,
  RISK_MONTHS,
  RISK_PAGE_SIZE,
} from '../contracts/index.ts';
import type {
  RegisterSettings,
  Risk,
  RiskBand,
  RiskClose,
  RiskInput,
  RiskList,
  RiskQuery,
  RiskResponse,
  RiskReview,
  RiskRow,
  RiskUpdate,
} from '../contracts/index.ts';
import {
  changesBetween,
  fieldProblem,
  governanceDb,
  matches,
  pageOf,
  todayFor,
  type Args,
  type GovernanceDependencies,
  type Tx,
} from './context.ts';
import { checkNamed, groupNames, openTaskCounts, ownerNames } from './names.ts';
import { readSettings } from './settings.ts';

export interface RiskParams {
  readonly params: { readonly riskId: string };
}

const selectRisks = (tx: Tx) =>
  governanceDb(tx)
    .selectFrom('governance.risk')
    .select((eb) => [
      'id',
      'title',
      'description',
      'category',
      'owner_id',
      'board_id',
      'response',
      'controls',
      'likelihood',
      'impact',
      'target_likelihood',
      'target_impact',
      eb.cast<string>('identified_on', 'text').as('identified_on'),
      eb.cast<string | null>('next_review_on', 'text').as('next_review_on'),
      eb.cast<string | null>('closed_on', 'text').as('closed_on'),
      'closed_reason',
      'updated_at',
    ]);

type RiskRecord = Awaited<ReturnType<ReturnType<typeof selectRisks>['executeTakeFirstOrThrow']>>;

interface Rating {
  readonly id: string;
  readonly risk_id: string;
  readonly rated_on: string;
  readonly likelihood: number;
  readonly impact: number;
  readonly note: string;
  readonly rated_by: string;
}

/** Ratings in the order they were made. */
const readRatings = (tx: Tx, riskId?: string): Promise<Rating[]> => {
  const query = governanceDb(tx)
    .selectFrom('governance.risk_rating')
    .select((eb) => [
      'id',
      'risk_id',
      eb.cast<string>('rated_on', 'text').as('rated_on'),
      'likelihood',
      'impact',
      'note',
      'rated_by',
    ])
    .orderBy('rated_on')
    .orderBy('created_at')
    .orderBy('id');
  return (riskId === undefined ? query : query.where('risk_id', '=', riskId)).execute();
};

/** Named in an event, without their values. */
const UNKEPT = ['title', 'description', 'controls', 'closed_reason'] as const;

const written = (input: RiskUpdate) => ({
  title: input.title,
  description: input.description,
  category: input.category,
  owner_id: input.ownerId,
  board_id: input.boardId,
  response: input.response,
  controls: input.controls,
  target_likelihood: input.targetLikelihood,
  target_impact: input.targetImpact,
  identified_on: input.identifiedOn,
});

const scoreOf = (at: { likelihood: number; impact: number }) => at.likelihood * at.impact;

/** By risk, in the order given. */
function byRisk(ratings: readonly Rating[]): Map<string, Rating[]> {
  const groups = new Map<string, Rating[]>();
  for (const rating of ratings) {
    const group = groups.get(rating.risk_id);
    if (group === undefined) groups.set(rating.risk_id, [rating]);
    else group.push(rating);
  }
  return groups;
}

/** How far the score moved at the last review that changed it. */
function moved(ratings: readonly Rating[]): number {
  for (let at = ratings.length - 1; at > 0; at -= 1) {
    const [after, before] = [ratings[at], ratings[at - 1]];
    if (after === undefined || before === undefined) break;
    const change = scoreOf(after) - scoreOf(before);
    if (change !== 0) return change;
  }
  return 0;
}

function toRow(
  risk: RiskRecord,
  about: {
    readonly settings: RegisterSettings;
    readonly today: string;
    readonly ratings: readonly Rating[];
    readonly owner: RiskRow['owner'];
    readonly board: RiskRow['board'];
    readonly openTasks: number;
  },
): RiskRow {
  const score = scoreOf(risk);
  return {
    id: risk.id,
    title: risk.title,
    category: risk.category,
    owner: about.owner,
    board: about.board,
    likelihood: risk.likelihood,
    impact: risk.impact,
    score,
    band: riskBand(score, about.settings),
    moved: moved(about.ratings),
    targetScore:
      risk.target_likelihood === null || risk.target_impact === null
        ? null
        : risk.target_likelihood * risk.target_impact,
    nextReviewOn: risk.next_review_on,
    overdue:
      risk.closed_on === null && risk.next_review_on !== null && risk.next_review_on < about.today,
    openTasks: about.openTasks,
    closedOn: risk.closed_on,
  };
}

const aboveTarget = (row: RiskRow) => row.targetScore !== null && row.score > row.targetScore;

const needOf: Record<NonNullable<RiskQuery['need']>, (row: RiskRow) => boolean> = {
  overdue: (row) => row.overdue,
  no_owner: (row) => row.owner === null,
  above_target: aboveTarget,
};

/** The last day of each of the months before this one, then today. */
function monthEnds(today: string): string[] {
  const first = `${today.slice(0, 7)}-01`;
  const ends = Array.from({ length: RISK_MONTHS - 1 }, (_unused, index) => {
    const start = addMonths(first, index - RISK_MONTHS + 2);
    return new Date(Date.parse(`${start}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  });
  return [...ends, today];
}

type Levels = Pick<RegisterSettings, 'mediumFrom' | 'highFrom'>;

/** A day on which what counts as medium or high changed, and what it was before. */
interface LevelChange extends Partial<Levels> {
  readonly on: string;
}

/**
 * When the levels changed since a day, oldest first, from the audit log, which
 * keeps what they were. A board was told of a past month by the levels then.
 */
async function levelChanges(tx: Tx, since: string): Promise<LevelChange[]> {
  const db = tx.$extendTables<{
    'app.tenant': { timezone: string };
    'app.audit_event': { action: string; occurred_at: Date; changes: unknown };
  }>();
  const { timezone } = await db
    .selectFrom('app.tenant')
    .select('timezone')
    .executeTakeFirstOrThrow();
  const rows = await db
    .selectFrom('app.audit_event')
    .select(['occurred_at', 'changes'])
    .where('action', '=', 'governance.register_setting.changed')
    .where('occurred_at', '>=', new Date(`${since}T00:00:00Z`))
    .orderBy('occurred_at')
    .execute();
  return rows.flatMap(({ occurred_at: at, changes }) => {
    const was = (column: string) =>
      (changes as Record<string, { before?: number } | undefined>)[
        `governance.register_setting.${column}`
      ]?.before;
    const [mediumFrom, highFrom] = [was('medium_from'), was('high_from')];
    if (mediumFrom === undefined && highFrom === undefined) return [];
    return [
      {
        on: todayIn(timezone, at),
        ...(mediumFrom === undefined ? {} : { mediumFrom }),
        ...(highFrom === undefined ? {} : { highFrom }),
      },
    ];
  });
}

/** The levels at the end of a day: what the first change after it says they were, or today's. */
const levelsOn = (on: string, changes: readonly LevelChange[], now: Levels): Levels => {
  const later = changes.filter((change) => change.on > on);
  return {
    mediumFrom:
      later.find(({ mediumFrom }) => mediumFrom !== undefined)?.mediumFrom ?? now.mediumFrom,
    highFrom: later.find(({ highFrom }) => highFrom !== undefined)?.highFrom ?? now.highFrom,
  };
};

function pictureOf(
  risks: readonly RiskRecord[],
  ratings: ReadonlyMap<string, readonly Rating[]>,
  settings: Levels,
  changes: readonly LevelChange[],
  today: string,
): RiskList['picture'] {
  return monthEnds(today).map((on) => {
    const levels = levelsOn(on, changes, settings);
    const counts: Record<RiskBand, number> = { high: 0, medium: 0, low: 0 };
    for (const risk of risks) {
      if (risk.closed_on !== null && risk.closed_on <= on) continue;
      const then = (ratings.get(risk.id) ?? []).findLast((rating) => rating.rated_on <= on);
      if (then !== undefined) counts[riskBand(scoreOf(then), levels)] += 1;
    }
    return { on, ...counts };
  });
}

export function riskHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);

  async function findRisk(tx: Tx, riskId: string, lock = false): Promise<RiskRecord> {
    const query = selectRisks(tx).where('id', '=', riskId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function openRisk(tx: Tx, riskId: string): Promise<RiskRecord> {
    const risk = await findRisk(tx, riskId, true);
    if (risk.closed_on !== null) throw deps.refuse(409, governanceRefusals.riskClosed);
    return risk;
  }

  const taskLinks = async (tx: Tx, riskId?: string) => {
    const query = governanceDb(tx)
      .selectFrom('governance.risk_task')
      .select(['risk_id as record', 'task_id as task']);
    return (riskId === undefined ? query : query.where('risk_id', '=', riskId)).execute();
  };

  async function readRisk(tx: Tx, riskId: string): Promise<Risk> {
    const risk = await findRisk(tx, riskId);
    const [settings, today, ratings, board, links] = await Promise.all([
      readSettings(tx),
      todayFor(deps, tx),
      readRatings(tx, riskId),
      groupNames(tx, [risk.board_id]),
      taskLinks(tx, riskId),
    ]);
    const names = await ownerNames(deps, tx, [
      risk.owner_id,
      ...ratings.map((rating) => rating.rated_by),
    ]);
    const openTasks = await openTaskCounts(deps, tx, links);
    return {
      ...toRow(risk, {
        settings,
        today,
        ratings,
        owner: names(risk.owner_id),
        board: board(risk.board_id),
        openTasks: openTasks(riskId),
      }),
      settings,
      today,
      updatedAt: risk.updated_at.toISOString(),
      description: risk.description,
      response: risk.response as RiskResponse,
      controls: risk.controls,
      targetLikelihood: risk.target_likelihood,
      targetImpact: risk.target_impact,
      identifiedOn: risk.identified_on,
      closedReason: risk.closed_reason,
      ratings: ratings
        .map((rating) => ({
          id: rating.id,
          on: rating.rated_on,
          likelihood: rating.likelihood,
          impact: rating.impact,
          score: scoreOf(rating),
          band: riskBand(scoreOf(rating), settings),
          note: rating.note,
          by: names(rating.rated_by)?.name ?? null,
        }))
        .reverse(),
    };
  }

  const getRisk = ({ tx, input }: Args<RiskParams>): Promise<Risk> =>
    readRisk(tx, input.params.riskId);

  async function listRisks({
    tx,
    context,
    input,
  }: Args<{ query: RiskQuery }> & {
    readonly context: { readonly session: OutsideCaller };
  }): Promise<RiskList> {
    const { query } = input;
    const [settings, today, risks, allRatings, links] = await Promise.all([
      readSettings(tx),
      todayFor(deps, tx),
      selectRisks(tx).orderBy('id').execute(),
      readRatings(tx),
      taskLinks(tx),
    ]);
    const first = monthEnds(today)[0] ?? today;
    const changed = await levelChanges(tx, first);
    const ratings = byRisk(allRatings);
    const [owners, boards, openTasks] = await Promise.all([
      ownerNames(
        deps,
        tx,
        risks.map((risk) => risk.owner_id),
      ),
      groupNames(
        tx,
        risks.map((risk) => risk.board_id),
      ),
      openTaskCounts(deps, tx, links),
    ]);
    const ownerOf = (id: string | null) => {
      const owner = owners(id);
      // Still told apart from a risk that nobody owns.
      return owner !== null && withholdsNames(context.session)
        ? { ...owner, name: NAME_WITHHELD }
        : owner;
    };
    const all = risks.map((risk) =>
      toRow(risk, {
        settings,
        today,
        ratings: ratings.get(risk.id) ?? [],
        owner: ownerOf(risk.owner_id),
        board: boards(risk.board_id),
        openTasks: openTasks(risk.id),
      }),
    );
    const open = all.filter((row) => row.closedOn === null);
    const wantClosed = query.state === 'closed';
    const place = query.place?.split('-').map(Number);
    const words = new Map(risks.map((risk) => [risk.id, `${risk.description} ${risk.controls}`]));
    const shown = pageOf(
      (wantClosed ? all.filter((row) => row.closedOn !== null) : open)
        .filter(
          (row) =>
            matches(query.search, row.title, row.category, words.get(row.id) ?? '') &&
            (query.band === undefined || row.band === query.band) &&
            (query.category === undefined || row.category === query.category) &&
            (query.board === undefined || row.board?.id === query.board) &&
            (query.owner === undefined || row.owner?.id === query.owner) &&
            (query.need === undefined || needOf[query.need](row)) &&
            (place === undefined || (row.likelihood === place[0] && row.impact === place[1])),
        )
        .sort(
          (a, b) =>
            (b.closedOn ?? '').localeCompare(a.closedOn ?? '') ||
            b.score - a.score ||
            (a.nextReviewOn ?? '9').localeCompare(b.nextReviewOn ?? '9') ||
            a.title.localeCompare(b.title, LANGUAGE),
        ),
      RISK_PAGE_SIZE,
      query.page,
    );
    const inBand = (band: RiskBand) => open.filter((row) => row.band === band).length;
    const grid = new Map<string, { likelihood: number; impact: number; count: number }>();
    for (const { likelihood, impact } of open) {
      const key = `${String(likelihood)}-${String(impact)}`;
      grid.set(key, { likelihood, impact, count: (grid.get(key)?.count ?? 0) + 1 });
    }
    const named = (pick: (row: RiskRow) => RiskRow['owner']) =>
      [
        ...new Map(
          all.flatMap((row) => {
            const one = pick(row);
            return one === null ? [] : [[one.id, one] as const];
          }),
        ).values(),
      ].sort((a, b) => a.name.localeCompare(b.name, LANGUAGE));
    return {
      today,
      settings,
      risks: shown.shown,
      total: shown.total,
      page: shown.page,
      pages: shown.pages,
      figures: {
        open: open.length,
        closed: all.length - open.length,
        high: inBand('high'),
        medium: inBand('medium'),
        low: inBand('low'),
        overdue: open.filter(needOf.overdue).length,
        noOwner: open.filter(needOf.no_owner).length,
        aboveTarget: open.filter(aboveTarget).length,
      },
      grid: [...grid.values()],
      picture: pictureOf(risks, ratings, settings, changed, today),
      levelsChangedOn: changed.findLast(({ on }) => on > first)?.on ?? null,
      categories: [...new Set(all.map((row) => row.category))].sort((a, b) =>
        a.localeCompare(b, LANGUAGE),
      ),
      owners: named((row) => row.owner),
      boards: named((row) => row.board),
    };
  }

  /** The date to look again: the one given, or the usual time from today. */
  async function reviewDate(tx: Tx, today: string, given: string | null): Promise<string> {
    if (given === null) return addMonths(today, (await readSettings(tx)).riskReviewMonths);
    if (given <= today) throw field('nextReviewOn', governanceMessages.nextReview);
    return given;
  }

  const rate = (
    tx: Tx,
    riskId: string,
    actor: string,
    today: string,
    { likelihood, impact, note }: { likelihood: number; impact: number; note: string },
  ) =>
    governanceDb(tx)
      .insertInto('governance.risk_rating')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        risk_id: riskId,
        rated_on: today,
        likelihood,
        impact,
        note,
        rated_by: actor,
      }))
      .execute();

  async function createRisk({ tx, context, input }: Args<{ body: RiskInput }>): Promise<Risk> {
    const { body } = input;
    const actor = context.membership.id;
    const today = await todayFor(deps, tx);
    if (body.identifiedOn > today) {
      throw field('identifiedOn', governanceMessages.riskIdentified);
    }
    await checkNamed(deps, tx, field, body);
    const values = {
      ...written(body),
      likelihood: body.likelihood,
      impact: body.impact,
      next_review_on: await reviewDate(tx, today, body.nextReviewOn),
    };
    const { id } = await governanceDb(tx)
      .insertInto('governance.risk')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...values,
        created_by: actor,
        updated_by: actor,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await rate(tx, id, actor, today, { ...body, note: '' });
    await context.audit.record({
      action: 'governance.risk.added',
      entityId: id,
      changes: changesBetween('governance.risk', {}, values, UNKEPT),
    });
    return readRisk(tx, id);
  }

  async function updateRisk({
    tx,
    context,
    input,
  }: Args<RiskParams & { body: RiskUpdate }>): Promise<Risk> {
    const { riskId } = input.params;
    const found = await openRisk(tx, riskId);
    if (input.body.identifiedOn > (await todayFor(deps, tx))) {
      throw field('identifiedOn', governanceMessages.riskIdentified);
    }
    await checkNamed(deps, tx, field, input.body, found);
    const values = written(input.body);
    const changes = changesBetween('governance.risk', { ...found }, values, UNKEPT);
    if (Object.keys(changes).length > 0) {
      await governanceDb(tx)
        .updateTable('governance.risk')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', riskId)
        .execute();
      await context.audit.record({ action: 'governance.risk.changed', entityId: riskId, changes });
    }
    return readRisk(tx, riskId);
  }

  async function reviewRisk({
    tx,
    context,
    input,
  }: Args<RiskParams & { body: RiskReview }>): Promise<Risk> {
    const { riskId } = input.params;
    const found = await openRisk(tx, riskId);
    const today = await todayFor(deps, tx);
    const values = {
      likelihood: input.body.likelihood,
      impact: input.body.impact,
      next_review_on: await reviewDate(tx, today, input.body.nextReviewOn),
    };
    await rate(tx, riskId, context.membership.id, today, input.body);
    await governanceDb(tx)
      .updateTable('governance.risk')
      .set({ ...values, updated_by: context.membership.id })
      .where('id', '=', riskId)
      .execute();
    await context.audit.record({
      action: 'governance.risk.reviewed',
      entityId: riskId,
      changes: changesBetween('governance.risk', { ...found }, values),
    });
    return readRisk(tx, riskId);
  }

  async function closeRisk({
    tx,
    context,
    input,
  }: Args<RiskParams & { body: RiskClose }>): Promise<Risk> {
    const { riskId } = input.params;
    await openRisk(tx, riskId);
    const today = await todayFor(deps, tx);
    await governanceDb(tx)
      .updateTable('governance.risk')
      .set({
        closed_on: today,
        closed_reason: input.body.reason,
        updated_by: context.membership.id,
      })
      .where('id', '=', riskId)
      .execute();
    await context.audit.record({
      action: 'governance.risk.closed',
      entityId: riskId,
      changes: {
        'governance.risk.closed_on': { before: null, after: today },
        'governance.risk.closed_reason': {},
      },
    });
    return readRisk(tx, riskId);
  }

  async function reopenRisk({ tx, context, input }: Args<RiskParams>): Promise<Risk> {
    const { riskId } = input.params;
    const found = await findRisk(tx, riskId, true);
    if (found.closed_on === null) throw deps.refuse(409, governanceRefusals.riskOpen);
    await governanceDb(tx)
      .updateTable('governance.risk')
      .set({ closed_on: null, closed_reason: '', updated_by: context.membership.id })
      .where('id', '=', riskId)
      .execute();
    await context.audit.record({
      action: 'governance.risk.reopened',
      entityId: riskId,
      changes: { 'governance.risk.closed_on': { before: found.closed_on, after: null } },
    });
    return readRisk(tx, riskId);
  }

  return { listRisks, getRisk, createRisk, updateRisk, reviewRisk, closeRisk, reopenRisk };
}
