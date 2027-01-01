// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How volunteering is set up. The whole document is saved at once: what it
// names by id is changed, what it adds has no id yet, and what it leaves out
// is taken out of use and kept, because people's history names it. Each save
// is one configuration version (rule 10) and one audit event.

import { formatMoney, type Currency } from '@pixel-scientists/domain/platform';

import type {
  Keeping,
  ListItemInput,
  RequirementInput,
  Settings,
  SettingsInput,
  StageInput,
  StageKind,
} from '../contracts/index.ts';
import { suggestedSettings } from '../contracts/index.ts';

import { auditLines, helpers, iso, tenantOf, volunteersDb, type Args, type Tx } from './context.ts';
import type { VolunteersContext, VolunteersDependencies } from './context.ts';

const NEW = '00000000-0000-0000-0000-000000000000';

/** The organisation's rules, or null before volunteering is set up. */
export async function readRules(tx: Tx) {
  return (
    (await volunteersDb(tx)
      .selectFrom('volunteers.setting')
      .select([
        'id',
        'intro',
        'hours_need_confirming',
        'lead_confirms_hours',
        'own_moves',
        'cancel_notice_hours',
        'remind_days',
        'takes_expenses',
        'emails_volunteers',
        'keep_years',
        'updated_at',
      ])
      .executeTakeFirst()) ?? null
  );
}

/** Every stage, those no longer in use included, in the organisation's order. */
export async function readStages(tx: Tx) {
  return volunteersDb(tx)
    .selectFrom('volunteers.stage')
    .select(['id', 'name', 'kind', 'position', 'gate', 'portal_words', 'archived_at'])
    .orderBy('position')
    .orderBy('id')
    .execute();
}

export type StageRow = Awaited<ReturnType<typeof readStages>>[number];

export async function readRequirements(tx: Tx) {
  return volunteersDb(tx)
    .selectFrom('volunteers.requirement')
    .select([
      'id',
      'name',
      'kind',
      'guidance',
      'levels',
      'quantity',
      'valid_months',
      'position',
      'archived_at',
    ])
    .orderBy('position')
    .orderBy('id')
    .execute();
}

export async function readLists(tx: Tx) {
  return volunteersDb(tx)
    .selectFrom('volunteers.list_item')
    .select(['id', 'list', 'name', 'unit', 'rate_minor', 'currency', 'position', 'archived_at'])
    .orderBy('position')
    .orderBy('id')
    .execute();
}

export async function toSettings(tx: Tx): Promise<Settings> {
  const db = volunteersDb(tx);
  const rules = await readRules(tx);
  const { currency } = await tenantOf(tx);
  if (rules === null) {
    const suggested = suggestedSettings;
    return {
      setUp: false,
      updatedAt: null,
      currency,
      rules: suggested.rules,
      stages: suggested.stages.map((stage) => ({ ...stage, id: NEW, people: 0 })),
      requirements: suggested.requirements.map((entry) => ({ ...entry, id: NEW, roles: 0 })),
      lists: suggested.lists.map((item) => ({ ...item, id: NEW })),
    };
  }
  const people = new Map(
    (
      await db
        .selectFrom('volunteers.involvement')
        .select((eb) => ['stage_id', eb.fn.countAll<string>().as('n')])
        .where('ended_on', 'is', null)
        .groupBy('stage_id')
        .execute()
    ).map((row) => [row.stage_id, Number(row.n)]),
  );
  const roles = new Map(
    (
      await db
        .selectFrom('volunteers.role_requirement')
        .select((eb) => ['requirement_id', eb.fn.countAll<string>().as('n')])
        .groupBy('requirement_id')
        .execute()
    ).map((row) => [row.requirement_id, Number(row.n)]),
  );
  const [stages, requirements, lists] = [
    await readStages(tx),
    await readRequirements(tx),
    await readLists(tx),
  ];
  return {
    setUp: true,
    updatedAt: iso(rules.updated_at),
    currency,
    rules: {
      intro: rules.intro,
      hoursNeedConfirming: rules.hours_need_confirming,
      leadConfirmsHours: rules.lead_confirms_hours,
      ownMoves: rules.own_moves,
      cancelNoticeHours: rules.cancel_notice_hours,
      remindDays: rules.remind_days,
      takesExpenses: rules.takes_expenses,
      emailsVolunteers: rules.emails_volunteers,
      keepYears: rules.keep_years,
    },
    stages: stages
      .filter((stage) => stage.archived_at === null)
      .map((stage) => ({
        id: stage.id,
        name: stage.name,
        kind: stage.kind as StageKind,
        gate: stage.gate as Settings['stages'][number]['gate'],
        portalWords: stage.portal_words,
        people: people.get(stage.id) ?? 0,
      })),
    requirements: requirements
      .filter((entry) => entry.archived_at === null)
      .map((entry) => ({
        id: entry.id,
        name: entry.name,
        kind: entry.kind as Settings['requirements'][number]['kind'],
        guidance: entry.guidance,
        levels: entry.levels,
        quantity: entry.quantity,
        validMonths: entry.valid_months,
        roles: roles.get(entry.id) ?? 0,
      })),
    lists: lists
      .filter((item) => item.archived_at === null)
      .map((item) => ({
        id: item.id,
        list: item.list as Settings['lists'][number]['list'],
        name: item.name,
        unit: item.unit,
        rateMinor: item.rate_minor === null ? null : Number(item.rate_minor),
      })),
  };
}

/** The stages that were renamed or wait for something else now, those added and those taken out. */
function stageChanges(before: Settings, after: readonly StageInput[]) {
  const was = before.stages;
  const old = new Map(was.map((stage) => [stage.id, stage]));
  const now = new Map(after.map((stage) => [stage.id, stage]));
  const named = {
    before: was.filter((one) => now.get(one.id)?.name !== one.name).map(({ name }) => name),
    after: after
      .filter((one) => one.id === null || old.get(one.id)?.name !== one.name)
      .map(({ name }) => name),
  };
  const gated = after.flatMap((one) => {
    const stage = one.id === null ? undefined : old.get(one.id);
    return stage === undefined || stage.gate === one.gate
      ? []
      : [{ before: `${stage.name}: ${stage.gate}`, after: `${one.name}: ${one.gate}` }];
  });
  return {
    ...(named.before.length + named.after.length === 0 ? {} : { 'volunteers.stage.name': named }),
    ...(gated.length === 0
      ? {}
      : {
          'volunteers.stage.gate': {
            before: gated.map((each) => each.before),
            after: gated.map((each) => each.after),
          },
        }),
  };
}

type Table = 'volunteers.stage' | 'volunteers.requirement' | 'volunteers.list_item';

/** What changed in what expenses are paid at, a line for each: none of it is said elsewhere. */
function rateChanges(
  before: Settings,
  after: readonly ListItemInput[],
): Record<string, { before: unknown; after: unknown }> {
  const say = (item: ListItemInput) =>
    item.rateMinor === null
      ? 'as paid'
      : `${formatMoney({ amountMinor: item.rateMinor, currency: before.currency as Currency })} a ${item.unit}`;
  const lines = (items: readonly ListItemInput[], others: readonly ListItemInput[]) =>
    items.flatMap((item) => {
      if (item.list !== 'expense_kind') return [];
      const other = others.find(({ id }) => id !== null && id === item.id);
      return other !== undefined && say(other) === say(item) ? [] : [`${item.name}: ${say(item)}`];
    });
  const [was, is] = [lines(before.lists, after), lines(after, before.lists)];
  return was.length + is.length === 0
    ? {}
    : { 'volunteers.list_item.rate_minor': { before: auditLines(was), after: auditLines(is) } };
}

export function settingsHandlers(deps: VolunteersDependencies) {
  const { refuse } = helpers(deps);

  /**
   * One list of the document written over the stored one. Names free up
   * first: whatever is left out is taken out of use, and whatever stays is
   * put aside, before anything takes a name.
   */
  async function writeList<Input extends { readonly id: string | null }>(
    tx: Tx,
    context: VolunteersContext,
    table: Table,
    inputs: readonly Input[],
    values: (input: Input, position: number) => Record<string, unknown>,
  ): Promise<void> {
    const db = tx.$extendTables<Record<Table, Record<string, unknown>>>();
    const by = context.membership.id;
    const stored = await db
      .selectFrom(table)
      .select('id')
      .where('archived_at', 'is', null)
      .forUpdate()
      .execute();
    const kept = new Set(inputs.flatMap(({ id }) => (id === null ? [] : [id])));
    const known = new Set(stored.map((row) => row['id'] as string));
    for (const id of kept) if (!known.has(id)) throw refuse('itemGone');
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

  async function write(tx: Tx, context: VolunteersContext, input: SettingsInput, id: string) {
    const { currency } = await tenantOf(tx);
    await writeList<StageInput>(
      tx,
      context,
      'volunteers.stage',
      input.stages,
      (stage, position) => ({
        name: stage.name,
        kind: stage.kind,
        position,
        gate: stage.gate,
        portal_words: stage.portalWords,
      }),
    );
    await writeList<RequirementInput>(
      tx,
      context,
      'volunteers.requirement',
      input.requirements,
      (entry, position) => ({
        name: entry.name,
        kind: entry.kind,
        guidance: entry.guidance,
        levels: entry.levels,
        quantity: entry.quantity,
        valid_months: entry.validMonths,
        position,
      }),
    );
    await writeList<ListItemInput>(
      tx,
      context,
      'volunteers.list_item',
      input.lists,
      (item, position) => ({
        ...(item.id === null ? { list: item.list } : {}),
        name: item.name,
        unit: item.unit,
        rate_minor: item.rateMinor,
        currency: item.rateMinor === null ? null : currency,
        position,
      }),
    );
    await deps.recordConfig(tx, context.membership.id, 'volunteers.setting', id, input);
  }

  const ruleValues = ({ rules }: SettingsInput) => ({
    intro: rules.intro,
    hours_need_confirming: rules.hoursNeedConfirming,
    lead_confirms_hours: rules.leadConfirmsHours,
    own_moves: rules.ownMoves,
    cancel_notice_hours: rules.cancelNoticeHours,
    remind_days: rules.remindDays,
    takes_expenses: rules.takesExpenses,
    emails_volunteers: rules.emailsVolunteers,
    keep_years: rules.keepYears,
  });

  async function getVolunteerSettings({ tx }: Args<unknown>): Promise<Settings> {
    return toSettings(tx);
  }

  /** The same people volunteers.clear_due_records() finds, but for a legal hold, which is not said here. */
  async function countVolunteersToClear({
    tx,
    input,
  }: Args<{ query: { years: number } }>): Promise<Keeping> {
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.volunteer as v')
      .select((eb) => [
        eb.fn.countAll<string>().as('people'),
        eb.fn
          .countAll<string>()
          .filterWhere((where) =>
            where.or([
              where.exists(
                where
                  .selectFrom('volunteers.expense_claim as c')
                  .select('c.id')
                  .whereRef('c.volunteer_id', '=', 'v.id')
                  .where('c.status', 'in', ['claimed', 'returned', 'asked', 'approved']),
              ),
              where.exists(
                where
                  .selectFrom('volunteers.hours as h')
                  .select('h.id')
                  .whereRef('h.volunteer_id', '=', 'v.id')
                  .where('h.status', '=', 'logged'),
              ),
            ]),
          )
          .as('unsettled'),
      ])
      .where('v.cleared_at', 'is', null)
      .where((eb) =>
        eb(
          eb.fn<string | null>('volunteers.stopped_on', [
            'v.tenant_id',
            'v.id',
            'v.left_on',
            'v.back_on',
          ]),
          '<',
          eb.cast<string>(
            eb.fn<Date>('date_subtract', [
              eb.fn<Date>('now', []),
              eb.fn<string>('make_interval', [
                eb.cast<number>(eb.val(input.query.years), 'integer'),
              ]),
            ]),
            'date',
          ),
        ),
      )
      .where((eb) => eb.not(eb.fn<boolean>('party.is_erased', ['v.tenant_id', 'v.person_id'])))
      .executeTakeFirstOrThrow();
    return { people: Number(row.people), unsettled: Number(row.unsettled) };
  }

  async function setUpVolunteering({ tx, context }: Args<unknown>): Promise<Settings> {
    const by = context.membership.id;
    const made = await volunteersDb(tx)
      .insertInto('volunteers.setting')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...ruleValues(suggestedSettings),
        created_by: by,
        updated_by: by,
      }))
      .onConflict((oc) => oc.column('tenant_id').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (made === undefined) throw refuse('alreadySetUp');
    await write(tx, context, suggestedSettings, made.id);
    await context.audit.record({ action: 'volunteers.setting.set_up', entityId: made.id });
    return toSettings(tx);
  }

  async function saveVolunteerSettings({
    tx,
    context,
    input,
  }: Args<{ body: SettingsInput }>): Promise<Settings> {
    const { body } = input;
    // Someone at a stage that goes stays where they are, so it cannot go while they are there.
    const before = await toSettings(tx);
    if (!before.setUp) throw refuse('notSetUp');
    // Whoever runs volunteering cannot lift a rule that is there to check them.
    if (
      body.rules.ownMoves !== before.rules.ownMoves &&
      !context.membership.permissions.has('platform.settings.manage')
    ) {
      throw refuse('ownMovesAdmin');
    }
    const kept = new Set(body.stages.map((stage) => stage.id));
    if (before.stages.some((stage) => !kept.has(stage.id) && stage.people > 0)) {
      throw refuse('stageInUse');
    }
    const kinds = new Map(before.stages.map((stage) => [stage.id, stage]));
    for (const stage of body.stages) {
      const was = stage.id === null ? undefined : kinds.get(stage.id);
      if (was !== undefined && was.kind !== stage.kind && was.people > 0)
        throw refuse('stageInUse');
    }
    const row = await volunteersDb(tx)
      .updateTable('volunteers.setting')
      .set({ ...ruleValues(body), updated_by: context.membership.id })
      .returning('id')
      .executeTakeFirstOrThrow();
    await write(tx, context, body, row.id);
    await context.audit.record({
      action: 'volunteers.setting.changed',
      entityId: row.id,
      changes: {
        ...stageChanges(before, body.stages),
        'volunteers.setting.hours_need_confirming': {
          before: before.rules.hoursNeedConfirming,
          after: body.rules.hoursNeedConfirming,
        },
        'volunteers.setting.lead_confirms_hours': {
          before: before.rules.leadConfirmsHours,
          after: body.rules.leadConfirmsHours,
        },
        'volunteers.setting.own_moves': {
          before: before.rules.ownMoves,
          after: body.rules.ownMoves,
        },
        'volunteers.setting.cancel_notice_hours': {
          before: before.rules.cancelNoticeHours,
          after: body.rules.cancelNoticeHours,
        },
        'volunteers.setting.remind_days': {
          before: before.rules.remindDays,
          after: body.rules.remindDays,
        },
        'volunteers.setting.takes_expenses': {
          before: before.rules.takesExpenses,
          after: body.rules.takesExpenses,
        },
        'volunteers.setting.emails_volunteers': {
          before: before.rules.emailsVolunteers,
          after: body.rules.emailsVolunteers,
        },
        'volunteers.setting.keep_years': {
          before: before.rules.keepYears,
          after: body.rules.keepYears,
        },
        ...rateChanges(before, body.lists),
      },
    });
    return toSettings(tx);
  }

  return {
    getVolunteerSettings,
    countVolunteersToClear,
    setUpVolunteering,
    saveVolunteerSettings,
  };
}
