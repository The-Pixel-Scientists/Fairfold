// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How an organisation works with bids: its settings, stages, fit questions
// and lists. A stage's kind is what the database holds a bid to, so it only
// changes while nothing is in the stage, and at least one of every kind is
// kept in use: without a stage to win in, a bid could never be won.

import {
  choiceLists,
  finderMessages,
  MAX_FIT_QUESTIONS,
  stageKinds,
  type Choice,
  type ChoiceInput,
  type ChoiceUpdate,
  type FinderSettings,
  type FitQuestion,
  type FitQuestionInput,
  type FitQuestionUpdate,
  type Order,
  type SettingsInput,
  type Stage,
  type StageInput,
  type StageUpdate,
} from '../contracts/index.ts';
import {
  blank,
  changesBetween,
  finderDb,
  iso,
  num,
  numOrNull,
  takenBy,
  type Args,
  type FinderContext,
  type FinderDependencies,
  type Reading,
  type Tx,
} from './context.ts';
import { usualChoices, usualFitQuestions, usualStages } from './defaults.ts';
import type { ReminderDays } from './reminders.ts';

const defaults = {
  signOff: 'always',
  signOffOverMinor: null,
  closingDays: 28,
  reportDays: 28,
  lookingFor: [],
  lookingIn: [],
  remindDays: 14,
  remindAgainDays: 3,
} as const satisfies SettingsInput;

/** What is kept, which always says whether to email. */
type KeptSettings = SettingsInput & ReminderDays;

/** The workspace's settings, or the usual ones before anybody has saved any. */
export async function readSettings(
  tx: Tx,
): Promise<KeptSettings & { readonly saved: boolean; readonly updatedAt: string | null }> {
  const row = await finderDb(tx)
    .selectFrom('finder.setting')
    .select([
      'sign_off',
      'sign_off_over_minor',
      'closing_days',
      'report_days',
      'looking_for',
      'looking_in',
      'remind_days',
      'remind_again_days',
      'updated_at',
    ])
    .executeTakeFirst();
  if (row === undefined) return { ...defaults, saved: false, updatedAt: null };
  return {
    signOff: row.sign_off as SettingsInput['signOff'],
    signOffOverMinor: numOrNull(row.sign_off_over_minor),
    closingDays: row.closing_days,
    reportDays: row.report_days,
    lookingFor: row.looking_for,
    lookingIn: row.looking_in as SettingsInput['lookingIn'],
    remindDays: row.remind_days,
    remindAgainDays: row.remind_again_days,
    saved: true,
    updatedAt: iso(row.updated_at),
  };
}

/** Whether a bid can go from start to finish: there is a stage of every kind. */
export const isSetUp = (stages: readonly Stage[]) =>
  stageKinds.every((kind) => stages.some((stage) => stage.kind === kind));

/** Every stage in order, archived ones too, with how many bids are in each. */
export async function readStages(tx: Tx): Promise<Stage[]> {
  const rows = await finderDb(tx)
    .selectFrom('finder.stage as s')
    .select((eb) => [
      's.id',
      's.name',
      's.kind',
      's.archived_at',
      's.updated_at',
      eb
        .selectFrom('finder.bid as b')
        .select((of) => of.fn.countAll<string>().as('bids'))
        .whereRef('b.stage_id', '=', 's.id')
        .as('bids'),
    ])
    .orderBy('s.position')
    .orderBy('s.name')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind as Stage['kind'],
    archived: row.archived_at !== null,
    bids: num(row.bids),
    updatedAt: iso(row.updated_at),
  }));
}

/** The fit questions in order, archived ones too. */
export async function readFitQuestions(tx: Tx): Promise<FitQuestion[]> {
  const rows = await finderDb(tx)
    .selectFrom('finder.fit_question')
    .select(['id', 'question', 'guidance', 'weight', 'must', 'archived_at', 'updated_at'])
    .orderBy('position')
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return rows.map(({ archived_at: archivedAt, updated_at: updatedAt, ...row }) => ({
    ...row,
    archived: archivedAt !== null,
    updatedAt: iso(updatedAt),
  }));
}

/** When the newest change to any row of a list was, as listChange() finds it. */
const newestOf = (rows: readonly { readonly updatedAt: string }[]): string | null =>
  rows
    .map(({ updatedAt }) => updatedAt)
    .sort()
    .at(-1) ?? null;
const stagesIn = (stages: Stage[]) => ({ stages, updatedAt: newestOf(stages) });
const questionsIn = (questions: FitQuestion[]) => ({ questions, updatedAt: newestOf(questions) });

export function setupHandlers(deps: FinderDependencies) {
  const naming = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (!['stage_name', 'choice_name'].includes(takenBy(error) ?? '')) throw error;
      throw deps.refuse(409, finderMessages.nameTaken, [
        { field: 'body.name', message: finderMessages.nameTaken },
      ]);
    }
  };

  const nextPosition = async (
    tx: Tx,
    table: 'finder.stage' | 'finder.fit_question',
  ): Promise<number> => {
    const { last } = await finderDb(tx)
      .selectFrom(table)
      .select((eb) => eb.fn.max<number | null>('position').as('last'))
      .executeTakeFirstOrThrow();
    return Math.min(last === null ? 0 : num(last) + 1, 999);
  };

  const settingsOf = async (tx: Tx): Promise<FinderSettings> => {
    const { currency } = await deps.books(tx);
    const kept = await readSettings(tx);
    return {
      updatedAt: kept.updatedAt,
      signOff: kept.signOff,
      signOffOverMinor: kept.signOffOverMinor,
      closingDays: kept.closingDays,
      reportDays: kept.reportDays,
      lookingFor: kept.lookingFor,
      lookingIn: kept.lookingIn,
      remindDays: kept.remindDays,
      remindAgainDays: kept.remindAgainDays,
      currency,
    };
  };

  const saveSettings = async (tx: Tx, context: FinderContext, body: SettingsInput) => {
    const { saved, ...before } = await readSettings(tx);
    const by = context.membership.id;
    const columns = (from: KeptSettings) => ({
      sign_off: from.signOff,
      sign_off_over_minor: from.signOffOverMinor,
      closing_days: from.closingDays,
      report_days: from.reportDays,
      looking_for: [...from.lookingFor],
      looking_in: [...from.lookingIn],
      remind_days: from.remindDays,
      remind_again_days: from.remindAgainDays,
    });
    const { remindDays = before.remindDays, remindAgainDays = before.remindAgainDays } = body;
    const after = columns({ ...body, remindDays, remindAgainDays });
    const row = await finderDb(tx)
      .insertInto('finder.setting')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...after,
        created_by: by,
        updated_by: by,
      }))
      .onConflict((conflict) =>
        conflict.column('tenant_id').doUpdateSet({ ...after, updated_by: by }),
      )
      .returning('id')
      .executeTakeFirstOrThrow();
    const changes = changesBetween('finder.setting', saved ? columns(before) : {}, after, [
      'sign_off',
      'sign_off_over_minor',
      'closing_days',
      'report_days',
      'remind_days',
      'remind_again_days',
    ]);
    if (Object.keys(changes).length > 0) {
      await context.audit.record({ action: 'finder.setting.changed', entityId: row.id, changes });
    }
  };

  const insertStage = async (tx: Tx, by: string, { name, kind }: StageInput, position: number) =>
    finderDb(tx)
      .insertInto('finder.stage')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        name,
        kind,
        position,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();

  const insertFitQuestion = async (
    tx: Tx,
    by: string,
    { question, guidance, weight, must }: FitQuestionInput,
    position: number,
  ) =>
    finderDb(tx)
      .insertInto('finder.fit_question')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        question,
        guidance: blank(guidance),
        weight,
        must,
        position,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();

  const insertChoice = async (tx: Tx, by: string, { list, name }: ChoiceInput) =>
    finderDb(tx)
      .insertInto('finder.choice')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        list,
        name,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();

  const readStage = async (tx: Tx, stageId: string): Promise<Stage> => {
    const stage = (await readStages(tx)).find(({ id }) => id === stageId);
    if (stage === undefined) throw deps.notFound();
    return stage;
  };
  const roomForQuestion = async (tx: Tx): Promise<void> => {
    const asked = (await readFitQuestions(tx)).filter(({ archived }) => !archived);
    if (asked.length >= MAX_FIT_QUESTIONS) {
      throw deps.refuse(409, finderMessages.fitQuestionsFull);
    }
  };
  const readFitQuestion = async (tx: Tx, questionId: string): Promise<FitQuestion> => {
    const question = (await readFitQuestions(tx)).find(({ id }) => id === questionId);
    if (question === undefined) throw deps.notFound();
    return question;
  };
  const choices = async (tx: Tx): Promise<Choice[]> => {
    const rows = await finderDb(tx)
      .selectFrom('finder.choice')
      .select(['id', 'list', 'name', 'archived_at', 'updated_at'])
      .orderBy('list')
      .orderBy('name')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      list: row.list as Choice['list'],
      name: row.name,
      archived: row.archived_at !== null,
      updatedAt: iso(row.updated_at),
    }));
  };
  const readChoice = async (tx: Tx, choiceId: string): Promise<Choice> => {
    const choice = (await choices(tx)).find(({ id }) => id === choiceId);
    if (choice === undefined) throw deps.notFound();
    return choice;
  };

  /** Puts every row of a table in the order given. A row left out keeps its place after them. */
  const reorder = async (
    { tx, context, input }: Args<{ body: Order }>,
    table: 'finder.stage' | 'finder.fit_question',
    action: 'finder.stage.changed' | 'finder.fit_question.changed',
  ) => {
    const db = finderDb(tx);
    const rows = await db.selectFrom(table).select(['id', 'position']).execute();
    const held = new Map(rows.map((row) => [row.id, row.position]));
    const { ids } = input.body;
    for (const [position, id] of ids.entries()) {
      const before = held.get(id);
      if (before === undefined) throw deps.notFound();
      if (before === position) continue;
      await db
        .updateTable(table)
        .set({ position, updated_by: context.membership.id })
        .where('id', '=', id)
        .execute();
      await context.audit.record({
        action,
        entityId: id,
        changes: { [`${table}.position`]: { before, after: position } },
      });
    }
  };

  return {
    readStage,
    readFitQuestion,
    readChoice,

    /** Writes the usual stages, questions and lists that are missing. A second time changes nothing. */
    startUp: async (tx: Tx, context: FinderContext): Promise<void> => {
      if (isSetUp(await readStages(tx))) return;
      const by = context.membership.id;
      // Saved as they stand, so that a second person setting up waits for the first.
      await saveSettings(tx, context, await readSettings(tx));
      const kinds = new Set((await readStages(tx)).map(({ kind }) => kind));
      for (const [position, stage] of usualStages.entries()) {
        if (!kinds.has(stage.kind)) {
          const { id } = await naming(() => insertStage(tx, by, stage, position));
          await context.audit.record({ action: 'finder.stage.added', entityId: id });
        }
      }
      if ((await readFitQuestions(tx)).length === 0) {
        for (const [position, question] of usualFitQuestions.entries()) {
          const { id } = await insertFitQuestion(tx, by, question, position);
          await context.audit.record({ action: 'finder.fit_question.added', entityId: id });
        }
      }
      if ((await choices(tx)).length === 0) {
        for (const list of choiceLists) {
          for (const name of usualChoices[list]) {
            const { id } = await insertChoice(tx, by, { list, name });
            await context.audit.record({ action: 'finder.choice.added', entityId: id });
          }
        }
      }
    },

    getSettings: ({ tx }: Reading) => settingsOf(tx),
    updateSettings: async ({ tx, context, input }: Args<{ body: SettingsInput }>) => {
      await saveSettings(tx, context, input.body);
      return settingsOf(tx);
    },

    listStages: async ({ tx }: Reading) => stagesIn(await readStages(tx)),
    addStage: async ({ tx, context, input }: Args<{ body: StageInput }>): Promise<Stage> => {
      const { id } = await naming(async () =>
        insertStage(tx, context.membership.id, input.body, await nextPosition(tx, 'finder.stage')),
      );
      await context.audit.record({ action: 'finder.stage.added', entityId: id });
      return readStage(tx, id);
    },
    updateStage: async ({
      tx,
      context,
      input,
    }: Args<{ params: { stageId: string }; body: StageUpdate }>): Promise<Stage> => {
      const { stageId } = input.params;
      const { name, kind, archived } = input.body;
      const before = await readStage(tx, stageId);
      if (before.bids > 0 && kind !== before.kind) {
        throw deps.refuse(409, finderMessages.stageInUse);
      }
      const left = (await readStages(tx)).filter(
        (stage) => stage.id !== stageId && !stage.archived,
      );
      if (!archived) left.push({ ...before, kind });
      if (stageKinds.some((needed) => !left.some((stage) => stage.kind === needed))) {
        throw deps.refuse(409, finderMessages.stageLast);
      }
      await naming(() =>
        finderDb(tx)
          .updateTable('finder.stage')
          .set((eb) => ({
            name,
            kind,
            archived_at: archived ? eb.fn.coalesce('archived_at', eb.fn<Date>('now', [])) : null,
            updated_by: context.membership.id,
          }))
          .where('id', '=', stageId)
          .execute(),
      );
      const changes = changesBetween(
        'finder.stage',
        { name: before.name, kind: before.kind, archived_at: before.archived },
        { name, kind, archived_at: archived },
        ['name', 'kind'],
      );
      if (Object.keys(changes).length > 0) {
        await context.audit.record({ action: 'finder.stage.changed', entityId: stageId, changes });
      }
      return readStage(tx, stageId);
    },
    orderStages: async (args: Args<{ body: Order }>) => {
      await reorder(args, 'finder.stage', 'finder.stage.changed');
      return stagesIn(await readStages(args.tx));
    },

    listFitQuestions: async ({ tx }: Reading) => questionsIn(await readFitQuestions(tx)),
    addFitQuestion: async ({
      tx,
      context,
      input,
    }: Args<{ body: FitQuestionInput }>): Promise<FitQuestion> => {
      await roomForQuestion(tx);
      const { id } = await insertFitQuestion(
        tx,
        context.membership.id,
        input.body,
        await nextPosition(tx, 'finder.fit_question'),
      );
      await context.audit.record({ action: 'finder.fit_question.added', entityId: id });
      return readFitQuestion(tx, id);
    },
    updateFitQuestion: async ({
      tx,
      context,
      input,
    }: Args<{
      params: { fitQuestionId: string };
      body: FitQuestionUpdate;
    }>): Promise<FitQuestion> => {
      const { fitQuestionId } = input.params;
      const { question, guidance, weight, must, archived } = input.body;
      const before = await readFitQuestion(tx, fitQuestionId);
      if (before.archived && !archived) await roomForQuestion(tx);
      await finderDb(tx)
        .updateTable('finder.fit_question')
        .set((eb) => ({
          question,
          guidance: blank(guidance),
          weight,
          must,
          archived_at: archived ? eb.fn.coalesce('archived_at', eb.fn<Date>('now', [])) : null,
          updated_by: context.membership.id,
        }))
        .where('id', '=', fitQuestionId)
        .execute();
      const changes = changesBetween(
        'finder.fit_question',
        { ...before, archived_at: before.archived },
        { question, guidance: blank(guidance), weight, must, archived_at: archived },
        ['question', 'guidance', 'weight', 'must'],
      );
      if (Object.keys(changes).length > 0) {
        await context.audit.record({
          action: 'finder.fit_question.changed',
          entityId: fitQuestionId,
          changes,
        });
      }
      return readFitQuestion(tx, fitQuestionId);
    },
    orderFitQuestions: async (args: Args<{ body: Order }>) => {
      await reorder(args, 'finder.fit_question', 'finder.fit_question.changed');
      return questionsIn(await readFitQuestions(args.tx));
    },

    listChoices: async ({ tx }: Reading) => ({ choices: await choices(tx) }),
    addChoice: async ({ tx, context, input }: Args<{ body: ChoiceInput }>): Promise<Choice> => {
      const { id } = await naming(() => insertChoice(tx, context.membership.id, input.body));
      await context.audit.record({ action: 'finder.choice.added', entityId: id });
      return readChoice(tx, id);
    },
    updateChoice: async ({
      tx,
      context,
      input,
    }: Args<{ params: { choiceId: string }; body: ChoiceUpdate }>): Promise<Choice> => {
      const { choiceId } = input.params;
      const { name, archived } = input.body;
      const before = await readChoice(tx, choiceId);
      await naming(() =>
        finderDb(tx)
          .updateTable('finder.choice')
          .set((eb) => ({
            name,
            archived_at: archived ? eb.fn.coalesce('archived_at', eb.fn<Date>('now', [])) : null,
            updated_by: context.membership.id,
          }))
          .where('id', '=', choiceId)
          .execute(),
      );
      const changes = changesBetween(
        'finder.choice',
        { name: before.name, archived_at: before.archived },
        { name, archived_at: archived },
        ['name'],
      );
      if (Object.keys(changes).length > 0) {
        await context.audit.record({
          action: 'finder.choice.changed',
          entityId: choiceId,
          changes,
        });
      }
      return readChoice(tx, choiceId);
    },
  };
}
