// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The stage and rubric routes' handlers. A round's stages and their rubrics
// are part of the round's configuration history, so a change to either
// writes a version of the round. A stage or criterion that applications or
// scores refer to cannot be removed: the database refuses it, and the
// request answers 409 and changes nothing.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import {
  configDiff,
  reviewKinds,
  type AdjustedScores,
  type Criterion,
  type ReviewKindName,
  type ReviewKindNameInput,
  type ReviewKindNameList,
  type ReviewQuestion,
  type RubricInput,
  type SavedAdjustedScores,
  type Stage,
  type StageList,
  type StagesInput,
  type UsedRubricList,
} from '../../contracts/index.ts';
import { partChanged } from './changed.ts';
import { recordConfig } from './change.ts';
import type { Args, GrantsDependencies, RoundParams } from './context.ts';
import { readCriteria, readQuestions, readRound, readStages, reviewKindNames } from './read.ts';
import { grantsDb, isInUse, type Tx } from './tables.ts';
import { stageFields, stageValues } from './values.ts';

const STAGE_IN_USE =
  'This stage has applications or reviews in it, so it cannot be removed. Keep the stage, or rename it.';

const CRITERION_IN_USE =
  'Reviewers have already scored this criterion, so it cannot be removed. Keep it in the list, or change its wording.';

const DEFAULT_KIND =
  'This is one of the kinds of review every funder starts with. Rename it in the Wording settings.';

const UNIQUE_VIOLATION = '23505';
const NAME_TAKEN = 'Another kind of review already has this name. Choose a different name.';

const QUESTION_IN_USE =
  'Reviewers have already answered this question, so it cannot be removed. Keep it in the list, or change its wording.';

const RUBRIC_USED =
  'Reviewers have started scoring on this rubric, so its criteria, its weights, its scales and what each score means stay as they are. To score on a different rubric, add another stage.';

const NO_RUBRIC =
  'This stage has no rubric, so it has no scores to adjust. Add criteria to its rubric first.';

/** The most rubrics the list to start from holds. */
const MAX_RUBRICS = 200;

type CriterionInput = RubricInput['criteria'][number];

/** What each score means as it is stored: nothing at all when no score is described. */
const wordsOf = ({ scoreWords = [] }: Pick<CriterionInput, 'scoreWords'>): string[] =>
  scoreWords.some((words) => words !== '') ? scoreWords : [];

/**
 * A criterion with its score descriptions settled: those sent, or, where they
 * were left out, those it already has while its scale is the same.
 */
function withWords(criterion: CriterionInput, before: Criterion | undefined): CriterionInput {
  const same =
    before?.scaleMin === criterion.scaleMin && before.scaleMax === criterion.scaleMax
      ? before.scoreWords
      : undefined;
  return { ...criterion, scoreWords: wordsOf({ scoreWords: criterion.scoreWords ?? same }) };
}

/** Whether a total already given would come out differently, or rest on different words. */
const scoresDifferently = (criterion: CriterionInput, before: Criterion | undefined): boolean =>
  before === undefined ||
  before.weight !== criterion.weight ||
  before.scaleMin !== criterion.scaleMin ||
  before.scaleMax !== criterion.scaleMax ||
  JSON.stringify(before.scoreWords ?? []) !== JSON.stringify(criterion.scoreWords ?? []);

const criterionColumns = (
  { label, guidance, weight, scaleMin, scaleMax, scoreWords = [] }: CriterionInput,
  position: number,
) => ({
  label,
  guidance,
  weight,
  scale_min: scaleMin,
  scale_max: scaleMax,
  score_words: scoreWords,
  position,
});

const questionColumns = (
  { label, guidance, required }: Pick<ReviewQuestion, 'label' | 'guidance' | 'required'>,
  position: number,
) => ({ label, guidance, required, position });

/**
 * What each item of a list holds now, by id, to leave alone the ones sent as
 * they are. Those keep their time, by which a reviewer is told that something
 * they scored or answered has changed since (#965).
 */
const heldBy = <T extends { id: string }>(
  items: readonly T[],
  columnsOf: (item: T, position: number) => object,
): ReadonlyMap<string, string> =>
  new Map(items.map((item, index) => [item.id, JSON.stringify(columnsOf(item, index + 1))]));

/** When one of the funder's own kinds of review was last named, or null before it has a name. */
async function kindChanged(tx: Tx, key: string, lock = false): Promise<Date | null> {
  const query = grantsDb(tx)
    .selectFrom('grants.review_kind')
    .select('updated_at')
    .where('key', '=', key);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
  return row?.updated_at ?? null;
}

/** The same, for the save about to be made, whose body names the kind. */
export const reviewKindChange = (tx: Tx, _params: unknown, body: unknown): Promise<Date | null> =>
  kindChanged(tx, (body as ReviewKindNameInput).key, true);

export function stageHandlers(deps: GrantsDependencies) {
  /** The list, with when any stage in it last changed (ADR 0089). */
  const listOf = async (tx: Tx, roundId: string): Promise<StageList> => ({
    stages: await readStages(tx, roundId),
    updatedAt: (await partChanged(tx, 'grants.stage', roundId))?.toISOString(),
  });

  async function listStages({ tx, input }: Args<RoundParams>): Promise<StageList> {
    const { roundId } = input.params;
    if ((await readRound(tx, roundId)) === undefined) throw deps.notFound();
    return listOf(tx, roundId);
  }

  /** Runs `removal`, answering 409 with `message` if anything still refers to what it removes. */
  async function removing(message: string, removal: () => Promise<unknown>): Promise<void> {
    try {
      await removal();
    } catch (error) {
      throw isInUse(error) ? deps.refuse(409, message) : error;
    }
  }

  async function setStages({
    tx,
    context,
    input,
  }: Args<RoundParams & { body: StagesInput }>): Promise<StageList> {
    const { roundId } = input.params;
    const db = grantsDb(tx);
    const actor = context.membership.id;
    if ((await readRound(tx, roundId, true)) === undefined) throw deps.notFound();

    const before = await readStages(tx, roundId);
    const known = new Set(before.map((stage) => stage.id));
    const { stages } = input.body;
    if (stages.some(({ id }) => id !== undefined && !known.has(id))) throw deps.notFound();

    const kept = new Set(stages.flatMap(({ id }) => id ?? []));
    const removed = before.filter(({ id }) => !kept.has(id)).map(({ id }) => id);
    if (removed.length > 0) {
      // Asked first: the database refuses to take a scored rubric apart before it gets to the
      // reviews. The round is held, so no reviewer can be assigned meanwhile.
      const reviewed = await db
        .selectFrom('grants.assignment')
        .select('id')
        .where('stage_id', 'in', removed)
        .limit(1)
        .executeTakeFirst();
      if (reviewed !== undefined) throw deps.refuse(409, STAGE_IN_USE);
      await removing(STAGE_IN_USE, async () => {
        await db.deleteFrom('grants.rubric_criterion').where('stage_id', 'in', removed).execute();
        await db.deleteFrom('grants.review_question').where('stage_id', 'in', removed).execute();
        await db.deleteFrom('grants.stage').where('id', 'in', removed).execute();
      });
    }

    const current = new Map(before.map((stage) => [stage.id, stage]));
    const first = stages.find(({ id }) => id !== undefined)?.id;
    for (const [index, { id, name }] of stages.entries()) {
      const position = index + 1;
      const stage = id === undefined ? undefined : current.get(id);
      if (stage === undefined) {
        await db
          .insertInto('grants.stage')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            round_id: roundId,
            name,
            position,
            created_by: actor,
            updated_by: actor,
          }))
          .execute();
      } else if (
        stage.name !== name ||
        stage.position !== position ||
        // A stage taken off leaves no time behind, so one that stays says the list changed.
        (removed.length > 0 && stage.id === first)
      ) {
        await db
          .updateTable('grants.stage')
          .set({ name, position, updated_by: actor })
          .where('id', '=', stage.id)
          .execute();
      }
    }

    const list = await listOf(tx, roundId);
    const diff = configDiff(stageValues(before), stageValues(list.stages));
    if (diff.length > 0) {
      await recordConfig(deps, tx, context, 'grants.round', roundId, diff);
      await context.audit.record({
        action: 'grants.round.stages_changed',
        entityId: roundId,
        changes: stageFields(diff),
      });
    }
    return list;
  }

  async function setRubric({
    tx,
    context,
    input,
  }: Args<{ params: { stageId: string }; body: RubricInput }>): Promise<Stage> {
    const { stageId } = input.params;
    const db = grantsDb(tx);
    const actor = context.membership.id;
    const stage = await db
      .selectFrom('grants.stage')
      .select('round_id')
      .where('id', '=', stageId)
      .executeTakeFirst();
    if (stage === undefined) throw deps.notFound();
    const roundId = stage.round_id;
    // Locks the round, so its set-up changes one request at a time.
    await readRound(tx, roundId, true);

    const before = (await readStages(tx, roundId)).find(({ id }) => id === stageId);
    if (before === undefined) throw deps.notFound();
    const known = new Set(before.criteria.map(({ id }) => id));
    if (input.body.criteria.some(({ id }) => id !== undefined && !known.has(id))) {
      throw deps.notFound();
    }
    const current = new Map(before.criteria.map((criterion) => [criterion.id, criterion]));
    const beforeOf = ({ id }: CriterionInput) => (id === undefined ? undefined : current.get(id));
    const criteria = input.body.criteria.map((criterion) =>
      withWords(criterion, beforeOf(criterion)),
    );
    // The round's row is held, and saving a score waits for it, so none arrives meanwhile.
    if (
      before.scoredReviews !== undefined &&
      (criteria.some((criterion) => scoresDifferently(criterion, beforeOf(criterion))) ||
        before.criteria.some(({ id }) => !criteria.some((criterion) => criterion.id === id)))
    ) {
      throw deps.refuse(409, RUBRIC_USED);
    }

    const { reviewKind, reviewsDueOn } = input.body;
    if (
      (reviewKind !== undefined && reviewKind !== before.reviewKind) ||
      (reviewsDueOn !== undefined && reviewsDueOn !== before.reviewsDueOn)
    ) {
      await db
        .updateTable('grants.stage')
        .set({
          ...(reviewKind === undefined ? {} : { review_kind: reviewKind }),
          ...(reviewsDueOn === undefined ? {} : { reviews_due_on: reviewsDueOn }),
          updated_by: actor,
        })
        .where('id', '=', stageId)
        .execute();
    }

    const kept = new Set(criteria.flatMap(({ id }) => id ?? []));
    const removed = [...known].filter((id) => !kept.has(id));
    if (removed.length > 0) {
      await removing(CRITERION_IN_USE, () =>
        db.deleteFrom('grants.rubric_criterion').where('id', 'in', removed).execute(),
      );
    }

    const held = heldBy(before.criteria, criterionColumns);
    for (const [index, criterion] of criteria.entries()) {
      const columns = criterionColumns(criterion, index + 1);
      if (criterion.id === undefined) {
        await db
          .insertInto('grants.rubric_criterion')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            stage_id: stageId,
            ...columns,
            created_by: actor,
            updated_by: actor,
          }))
          .execute();
      } else if (held.get(criterion.id) !== JSON.stringify(columns)) {
        await db
          .updateTable('grants.rubric_criterion')
          .set({ ...columns, updated_by: actor })
          .where('id', '=', criterion.id)
          .execute();
      }
    }

    const { questions } = input.body;
    if (questions !== undefined) {
      await setQuestions(tx, stageId, before.questions ?? [], questions, actor);
    }

    const finalKind = reviewKind ?? before.reviewKind;
    const after = {
      ...before,
      reviewKind: finalKind,
      reviewKindName: (await reviewKindNames(tx)).get(finalKind) ?? null,
      reviewsDueOn: reviewsDueOn === undefined ? before.reviewsDueOn : reviewsDueOn,
      criteria: (await readCriteria(tx, [stageId])).get(stageId) ?? [],
      questions: (await readQuestions(tx, [stageId])).get(stageId) ?? [],
    };
    const diff = configDiff(stageValues([before]), stageValues([after]));
    if (diff.length === 0) return after;
    // The stage's own time covers its rubric, so somebody saving an older copy is told (ADR 0089).
    const { updated_at } = await db
      .updateTable('grants.stage')
      .set({ updated_by: actor })
      .where('id', '=', stageId)
      .returning('updated_at')
      .executeTakeFirstOrThrow();
    await recordConfig(deps, tx, context, 'grants.round', roundId, diff);
    await context.audit.record({
      action: 'grants.stage.rubric_changed',
      entityId: stageId,
      changes: stageFields(
        diff,
        new Map([...before.criteria, ...after.criteria].map(({ id, label }) => [id, label])),
      ),
    });
    return { ...after, updatedAt: updated_at.toISOString() };
  }

  /** Makes the stage's questions answered in words exactly `questions`, in order. */
  async function setQuestions(
    tx: Tx,
    stageId: string,
    before: readonly ReviewQuestion[],
    questions: NonNullable<RubricInput['questions']>,
    actor: string,
  ): Promise<void> {
    const db = grantsDb(tx);
    const known = new Set(before.map(({ id }) => id));
    if (questions.some(({ id }) => id !== undefined && !known.has(id))) throw deps.notFound();
    const kept = new Set(questions.flatMap(({ id }) => id ?? []));
    const removed = [...known].filter((id) => !kept.has(id));
    if (removed.length > 0) {
      await removing(QUESTION_IN_USE, () =>
        db.deleteFrom('grants.review_question').where('id', 'in', removed).execute(),
      );
    }
    const held = heldBy(before, questionColumns);
    for (const [index, { id, ...question }] of questions.entries()) {
      const columns = questionColumns(question, index + 1);
      if (id === undefined) {
        await db
          .insertInto('grants.review_question')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            stage_id: stageId,
            ...columns,
            created_by: actor,
            updated_by: actor,
          }))
          .execute();
      } else if (held.get(id) !== JSON.stringify(columns)) {
        await db
          .updateTable('grants.review_question')
          .set({ ...columns, updated_by: actor })
          .where('id', '=', id)
          .execute();
      }
    }
  }

  /** The rubrics of the funder's stages, the latest rounds' first. Programmes carry no secrets between their managers. */
  async function listRubrics({ tx }: Args<unknown>): Promise<UsedRubricList> {
    const found = await grantsDb(tx)
      .selectFrom('grants.stage as s')
      .innerJoin('grants.round as r', 'r.id', 's.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select([
        's.id',
        's.name',
        'r.id as round_id',
        'r.title as round_title',
        'p.id as programme_id',
        'p.title as programme_title',
      ])
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('grants.rubric_criterion as c')
            .select('c.id')
            .whereRef('c.stage_id', '=', 's.id'),
        ),
      )
      .orderBy('r.opens_at', 'desc')
      .orderBy('r.id')
      .orderBy('s.position')
      .limit(MAX_RUBRICS + 1)
      .execute();
    const stages = found.slice(0, MAX_RUBRICS);
    const ids = stages.map((stage) => stage.id);
    const criteria = await readCriteria(tx, ids);
    const questions = await readQuestions(tx, ids);
    return {
      rubrics: stages.map((stage) => ({
        stage: { id: stage.id, name: stage.name },
        round: { id: stage.round_id, title: stage.round_title },
        programme: { id: stage.programme_id, title: stage.programme_title },
        criteria: criteria.get(stage.id) ?? [],
        questions: questions.get(stage.id) ?? [],
      })),
      more: found.length > stages.length,
    };
  }

  /**
   * Switches a stage's adjusted scores on or off (ADR 0129). It writes to no
   * score: what is adjusted is worked out each time scores are read. The
   * round's history and the audit trail both keep the change.
   */
  async function setAdjustedScores({
    tx,
    context,
    input,
  }: Args<{
    params: { stageId: string };
    body: AdjustedScores;
  }>): Promise<SavedAdjustedScores> {
    const { stageId } = input.params;
    const { on } = input.body;
    const db = grantsDb(tx);
    const stage = await db
      .selectFrom('grants.stage')
      .select('round_id')
      .where('id', '=', stageId)
      .executeTakeFirst();
    if (stage === undefined) throw deps.notFound();
    await readRound(tx, stage.round_id, true);
    const before = (await readStages(tx, stage.round_id)).find(({ id }) => id === stageId);
    if (before === undefined) throw deps.notFound();
    const was = before.adjustScores ?? false;
    if (was === on) return { on, updatedAt: before.updatedAt };
    if (on && before.criteria.length === 0) throw deps.refuse(409, NO_RUBRIC);
    const { updated_at } = await db
      .updateTable('grants.stage')
      .set({ adjust_scores: on, updated_by: context.membership.id })
      .where('id', '=', stageId)
      .returning('updated_at')
      .executeTakeFirstOrThrow();
    await recordConfig(
      deps,
      tx,
      context,
      'grants.round',
      stage.round_id,
      configDiff(stageValues([before]), stageValues([{ ...before, adjustScores: on }])),
    );
    await context.audit.record({
      action: 'grants.stage.adjusted_scores_changed',
      entityId: stageId,
      changes: { 'grants.stage.adjust_scores': { before: was, after: on } },
    });
    return { on, updatedAt: updated_at.toISOString() };
  }

  async function listReviewKindNames({ tx }: Args<unknown>): Promise<ReviewKindNameList> {
    const kinds = await grantsDb(tx)
      .selectFrom('grants.review_kind')
      .select(['key', 'name', 'updated_at'])
      .execute();
    return {
      kinds: kinds
        .map(({ key, name, updated_at }) => ({ key, name, updatedAt: updated_at.toISOString() }))
        .sort((a, b) => a.name.localeCompare(b.name, LANGUAGE)),
    };
  }

  /**
   * Names one of the funder's own kinds of review, or renames it. The key is
   * kept, so every stage holding the kind reads the new name at once. A
   * default kind is renamed in the Wording settings instead, and a name
   * another kind already has is refused.
   */
  async function nameReviewKind({
    tx,
    context,
    input,
  }: Args<{ body: ReviewKindNameInput }>): Promise<ReviewKindName> {
    const { key, name } = input.body;
    if (Object.hasOwn(reviewKinds, key)) throw deps.refuse(409, DEFAULT_KIND);
    const db = grantsDb(tx);
    const actor = context.membership.id;
    const before = (await reviewKindNames(tx)).get(key) ?? null;
    if (before === name)
      return { key, name, updatedAt: (await kindChanged(tx, key))?.toISOString() };
    const lower = name.toLocaleLowerCase(LANGUAGE);
    // A shipped kind's name counts as taken too, so no two kinds read alike.
    const taken =
      [...(await reviewKindNames(tx))].some(
        ([other, word]) => other !== key && word.toLocaleLowerCase(LANGUAGE) === lower,
      ) || Object.values(reviewKinds).some((label) => label.toLocaleLowerCase(LANGUAGE) === lower);
    if (taken) throw deps.refuse(409, NAME_TAKEN);
    try {
      await db
        .insertInto('grants.review_kind')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          key,
          name,
          created_by: actor,
          updated_by: actor,
        }))
        .onConflict((conflict) =>
          conflict.columns(['tenant_id', 'key']).doUpdateSet({ name, updated_by: actor }),
        )
        .execute();
    } catch (error) {
      // Two saves of one name at once: the second meets the unique name.
      if ((error as { code?: unknown }).code === UNIQUE_VIOLATION) {
        throw deps.refuse(409, NAME_TAKEN);
      }
      throw error;
    }
    await context.audit.record({
      action: 'grants.review_kind.named',
      entityId: context.session.tenant,
      changes: { 'grants.review_kind.name': { before, after: name } },
    });
    return { key, name, updatedAt: (await kindChanged(tx, key))?.toISOString() };
  }

  return {
    listStages,
    setStages,
    setRubric,
    listRubrics,
    setAdjustedScores,
    listReviewKindNames,
    nameReviewKind,
  };
}
