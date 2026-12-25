// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the organisation runs recruitment: its rules, its stages and its
// lists. Every read answers what Fairfold suggests until someone sets it up,
// so a new organisation sees the shape of the tool before it commits to one.
// A stage or list item left out of the document is taken out of use and its
// history kept.

import type {
  ListItemInput,
  Settings,
  SettingsInput,
  StageInput,
  StageKind,
} from '../contracts/index.ts';
import { suggestedSettings } from '../contracts/index.ts';
import { helpers, iso, peopleDb, tenant, tenantOf, type Args, type Tx } from './context.ts';
import type { PeopleContext, PeopleDependencies } from './context.ts';

const NEW = '00000000-0000-0000-0000-000000000000';

/** The organisation's rules, or null before recruitment is set up. */
export async function readRules(tx: Tx) {
  return (
    (await peopleDb(tx)
      .selectFrom('people.setting')
      .select([
        'id',
        'intro',
        'needs_approval',
        'blind',
        'scorers_needed',
        'score_words',
        'keep_months',
        'keep_hired_months',
        'emails_candidates',
        'monitoring_questions',
        'updated_at',
      ])
      .executeTakeFirst()) ?? null
  );
}

/** Every stage, those no longer in use included, in the organisation's order. */
export async function readStages(tx: Tx) {
  const rows = await peopleDb(tx)
    .selectFrom('people.stage')
    .select(['id', 'name', 'kind', 'position', 'portal_words', 'archived_at'])
    .orderBy('position')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({ ...row, kind: row.kind as StageKind }));
}

export type StageRow = Awaited<ReturnType<typeof readStages>>[number];

/** The first stage in use of a kind, or undefined where the settings have none. */
export const firstStage = (stages: readonly StageRow[], kind: StageKind): StageRow | undefined =>
  stages.find((stage) => stage.kind === kind && stage.archived_at === null);

export async function readLists(tx: Tx) {
  return peopleDb(tx)
    .selectFrom('people.list_item')
    .select(['id', 'list', 'name', 'position', 'archived_at'])
    .orderBy('position')
    .orderBy('id')
    .execute();
}

/** What a member chooses from one list now. */
export const inUse = (
  lists: Awaited<ReturnType<typeof readLists>>,
  list: ListItemInput['list'],
): { id: string; name: string }[] =>
  lists
    .filter((item) => item.list === list && item.archived_at === null)
    .map(({ id, name }) => ({ id, name }));

export async function toSettings(tx: Tx): Promise<Settings> {
  const rules = await readRules(tx);
  const { currency } = await tenantOf(tx);
  if (rules === null) {
    return {
      setUp: false,
      updatedAt: null,
      currency,
      rules: suggestedSettings.rules,
      stages: suggestedSettings.stages.map((stage) => ({ ...stage, id: NEW, candidates: 0 })),
      lists: suggestedSettings.lists.map((item) => ({ ...item, id: NEW })),
    };
  }
  const candidates = new Map(
    (
      await peopleDb(tx)
        .selectFrom('people.candidate')
        .select((eb) => ['stage_id', eb.fn.countAll<string>().as('n')])
        .groupBy('stage_id')
        .execute()
    ).map((row) => [row.stage_id, Number(row.n)]),
  );
  return {
    setUp: true,
    updatedAt: iso(rules.updated_at),
    currency,
    rules: {
      intro: rules.intro,
      needsApproval: rules.needs_approval,
      blind: rules.blind,
      scorersNeeded: rules.scorers_needed,
      scoreWords: rules.score_words,
      keepMonths: rules.keep_months,
      keepHiredMonths: rules.keep_hired_months,
      emailsCandidates: rules.emails_candidates,
      monitoringQuestions: rules.monitoring_questions,
    },
    stages: (await readStages(tx))
      .filter((stage) => stage.archived_at === null)
      .map((stage) => ({
        id: stage.id,
        name: stage.name,
        kind: stage.kind,
        portalWords: stage.portal_words,
        candidates: candidates.get(stage.id) ?? 0,
      })),
    lists: (await readLists(tx))
      .filter((item) => item.archived_at === null)
      .map(({ id, list, name }) => ({ id, list: list as ListItemInput['list'], name })),
  };
}

type Table = 'people.stage' | 'people.list_item';

export function settingsHandlers(deps: PeopleDependencies) {
  const { refuse } = helpers(deps);

  /**
   * One list of the document written over the stored one. Names free up
   * first: everything is taken out of use, then what stays is put back under
   * the name it has now.
   */
  async function writeList<Input extends { readonly id: string | null }>(
    tx: Tx,
    by: string,
    table: Table,
    inputs: readonly Input[],
    values: (input: Input, position: number) => Record<string, unknown>,
  ): Promise<void> {
    const db = tx.$extendTables<Record<Table, Record<string, unknown>>>();
    const stored = await db
      .selectFrom(table)
      .select('id')
      .where('archived_at', 'is', null)
      .forUpdate()
      .execute();
    const known = new Set(stored.map((row) => row['id'] as string));
    if (inputs.some(({ id }) => id !== null && !known.has(id))) throw refuse('itemGone');
    if (known.size > 0) {
      await db
        .updateTable(table)
        .set((eb) => ({ archived_at: eb.fn<Date>('now', []), updated_by: by }))
        .where('id', 'in', [...known])
        .execute();
    }
    for (const [position, input] of inputs.entries()) {
      const row = { ...values(input, position), updated_by: by };
      if (input.id === null) {
        await db
          .insertInto(table)
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            ...row,
            created_by: by,
          }))
          .execute();
      } else {
        await db
          .updateTable(table)
          .set({ ...row, archived_at: null })
          .where('id', '=', input.id)
          .execute();
      }
    }
  }

  async function write(tx: Tx, context: PeopleContext, input: SettingsInput, id: string) {
    const by = context.membership.id;
    await writeList<StageInput>(tx, by, 'people.stage', input.stages, (stage, position) => ({
      name: stage.name,
      kind: stage.kind,
      position,
      portal_words: stage.portalWords,
    }));
    await writeList<ListItemInput>(tx, by, 'people.list_item', input.lists, (item, position) => ({
      ...(item.id === null ? { list: item.list } : {}),
      name: item.name,
      position,
    }));
    await deps.recordConfig(tx, by, 'people.setting', id, input);
  }

  const ruleValues = ({ rules }: SettingsInput) => ({
    intro: rules.intro,
    needs_approval: rules.needsApproval,
    blind: rules.blind,
    scorers_needed: rules.scorersNeeded,
    score_words: rules.scoreWords,
    keep_months: rules.keepMonths,
    keep_hired_months: rules.keepHiredMonths,
    emails_candidates: rules.emailsCandidates,
    monitoring_questions: rules.monitoringQuestions,
  });

  async function getRecruitmentSettings({ tx }: Args<unknown>): Promise<Settings> {
    return toSettings(tx);
  }

  async function setUpRecruitment({ tx, context }: Args<unknown>): Promise<Settings> {
    const by = context.membership.id;
    const made = await peopleDb(tx)
      .insertInto('people.setting')
      .values((eb) => ({
        tenant_id: tenant(eb),
        ...ruleValues(suggestedSettings),
        created_by: by,
        updated_by: by,
      }))
      .onConflict((oc) => oc.column('tenant_id').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (made === undefined) throw refuse('alreadySetUp');
    await write(tx, context, suggestedSettings, made.id);
    await context.audit.record({ action: 'people.setting.set_up', entityId: made.id });
    return toSettings(tx);
  }

  async function saveRecruitmentSettings({
    tx,
    context,
    input,
  }: Args<{ body: SettingsInput }>): Promise<Settings> {
    const { body } = input;
    const before = await toSettings(tx);
    if (!before.setUp) throw refuse('notSetUp');
    // A stage says what became of everyone who is at it, those whose application has ended included.
    const wanted = new Map(body.stages.map((stage) => [stage.id, stage.kind]));
    if (
      before.stages.some((stage) => stage.candidates > 0 && wanted.get(stage.id) !== stage.kind)
    ) {
      throw refuse('stageInUse');
    }
    const row = await peopleDb(tx)
      .updateTable('people.setting')
      .set({ ...ruleValues(body), updated_by: context.membership.id })
      .returning('id')
      .executeTakeFirstOrThrow();
    await write(tx, context, body, row.id);
    const changed = (
      [
        ['needs_approval', 'needsApproval'],
        ['blind', 'blind'],
        ['scorers_needed', 'scorersNeeded'],
        ['keep_months', 'keepMonths'],
        ['keep_hired_months', 'keepHiredMonths'],
        ['emails_candidates', 'emailsCandidates'],
      ] as const
    ).filter(([, rule]) => before.rules[rule] !== body.rules[rule]);
    await context.audit.record({
      action: 'people.setting.changed',
      entityId: row.id,
      changes: Object.fromEntries(
        changed.map(([column, rule]) => [
          `people.setting.${column}`,
          { before: before.rules[rule], after: body.rules[rule] },
        ]),
      ),
    });
    return toSettings(tx);
  }

  return { getRecruitmentSettings, setUpRecruitment, saveRecruitmentSettings };
}
