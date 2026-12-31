// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the organisation runs its membership: its rules, its grades and its
// lists. Every read answers what Fairfold suggests until someone sets it up,
// so a new organisation sees the shape of the tool before it commits to one.
// A grade or list item left out of the document is taken out of use and its
// history kept. A new price is for the next term: what a member has been
// asked for already stays as it was.

import { formatMoney, type Currency } from '@pixel-scientists/domain/platform';

import type {
  Grade,
  GradeInput,
  GradeKind,
  Keeping,
  ListItemInput,
  ListName,
  Rules,
  Settings,
  SettingsInput,
} from '../contracts/index.ts';
import { suggestedSettings } from '../contracts/index.ts';
import {
  auditLines,
  currencyOf,
  helpers,
  iso,
  membershipDb,
  tenant,
  type Args,
  type MembershipContext,
  type MembershipDependencies,
  type Tx,
} from './context.ts';

const NEW = '00000000-0000-0000-0000-000000000000';

/** The organisation's rules, or null before membership is set up. */
export async function readRules(tx: Tx) {
  return (
    (await membershipDb(tx)
      .selectFrom('membership.setting')
      .select([
        'id',
        'currency',
        'intro',
        'pay_words',
        'year_kind',
        'year_month',
        'part_year',
        'starts_when_paid',
        'pay_days',
        'renew_days',
        'remind_before',
        'remind_after',
        'grace_days',
        'needs_approval',
        'number_prefix',
        'next_number',
        'emails_members',
        'directory',
        'development',
        'development_unit',
        'development_month',
        'keep_years',
        'certificates',
        'certificate_words',
        'certificate_signer',
        'updated_at',
      ])
      .executeTakeFirst()) ?? null
  );
}

export type RulesRow = NonNullable<Awaited<ReturnType<typeof readRules>>>;

/** Every grade, those no longer in use included, in the organisation's order. */
export async function readGrades(tx: Tx) {
  const rows = await membershipDb(tx)
    .selectFrom('membership.grade')
    .select([
      'id',
      'name',
      'who',
      'summary',
      'criteria',
      'post_nominals',
      'price_minor',
      'joining_minor',
      'months',
      'open',
      'form_id',
      'development_target',
      'position',
      'archived_at',
    ])
    .orderBy('position')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    who: row.who as GradeKind,
    summary: row.summary,
    criteria: row.criteria,
    postNominals: row.post_nominals,
    priceMinor: Number(row.price_minor),
    joiningMinor: Number(row.joining_minor),
    months: row.months,
    open: row.open,
    formId: row.form_id,
    developmentTarget: row.development_target === null ? null : Number(row.development_target),
    archived: row.archived_at !== null,
  }));
}

export type GradeRow = Awaited<ReturnType<typeof readGrades>>[number];

/** A grade as the settings page edits it. */
const toGradeInput = (row: GradeRow): Omit<Grade, 'members'> => ({
  id: row.id,
  name: row.name,
  who: row.who,
  summary: row.summary,
  criteria: row.criteria,
  postNominals: row.postNominals,
  priceMinor: row.priceMinor,
  joiningMinor: row.joiningMinor,
  months: row.months,
  open: row.open,
  formId: row.formId,
  developmentTarget: row.developmentTarget,
});

export const gradesById = async (tx: Tx): Promise<ReadonlyMap<string, GradeRow>> =>
  new Map((await readGrades(tx)).map((grade) => [grade.id, grade]));

/** Whether a grade is for someone of this kind. */
export const suits = (who: GradeKind, kind: 'person' | 'organisation'): boolean =>
  who === 'either' || who === kind;

export async function readLists(tx: Tx) {
  return membershipDb(tx)
    .selectFrom('membership.list_item')
    .select(['id', 'list', 'name', 'position', 'archived_at'])
    .orderBy('position')
    .orderBy('id')
    .execute();
}

export type ListRow = Awaited<ReturnType<typeof readLists>>[number];

/** What someone chooses from one list now. */
export const inUse = (lists: readonly ListRow[], list: ListName): { id: string; name: string }[] =>
  lists
    .filter((item) => item.list === list && item.archived_at === null)
    .map(({ id, name }) => ({ id, name }));

const toRules = (row: RulesRow): Rules => ({
  intro: row.intro,
  payWords: row.pay_words,
  yearKind: row.year_kind as Rules['yearKind'],
  yearMonth: row.year_month,
  partYear: row.part_year,
  startsWhenPaid: row.starts_when_paid,
  payDays: row.pay_days,
  renewDays: row.renew_days,
  remindBefore: row.remind_before,
  remindAfter: row.remind_after,
  graceDays: row.grace_days,
  needsApproval: row.needs_approval,
  numberPrefix: row.number_prefix,
  nextNumber: Number(row.next_number),
  emailsMembers: row.emails_members,
  directory: row.directory as Rules['directory'],
  development: row.development,
  developmentUnit: row.development_unit,
  developmentMonth: row.development_month,
  keepYears: row.keep_years,
  certificates: row.certificates,
  certificateWords: row.certificate_words,
  certificateSigner: row.certificate_signer,
});

const ruleValues = ({ rules }: SettingsInput) => ({
  intro: rules.intro,
  pay_words: rules.payWords,
  year_kind: rules.yearKind,
  year_month: rules.yearMonth,
  part_year: rules.partYear,
  starts_when_paid: rules.startsWhenPaid,
  pay_days: rules.payDays,
  renew_days: rules.renewDays,
  remind_before: rules.remindBefore,
  remind_after: rules.remindAfter,
  grace_days: rules.graceDays,
  needs_approval: rules.needsApproval,
  number_prefix: rules.numberPrefix,
  next_number: rules.nextNumber,
  emails_members: rules.emailsMembers,
  directory: rules.directory,
  development: rules.development,
  development_unit: rules.developmentUnit,
  development_month: rules.developmentMonth,
  keep_years: rules.keepYears,
  certificates: rules.certificates,
  certificate_words: rules.certificateWords,
  certificate_signer: rules.certificateSigner,
});

type Table = 'membership.grade' | 'membership.list_item';

/** What changed in the grades' prices and targets, a line for each grade: none of it is said elsewhere. */
function gradeChanges(
  before: readonly GradeInput[],
  after: readonly GradeInput[],
  { currency, unit }: { readonly currency: string; readonly unit: string },
) {
  const money = (amountMinor: number) =>
    formatMoney({ amountMinor, currency: currency as Currency });
  const words = {
    price_minor: (grade: GradeInput) => money(grade.priceMinor),
    joining_minor: (grade: GradeInput) => money(grade.joiningMinor),
    development_target: (grade: GradeInput) =>
      grade.developmentTarget === null ? 'none' : `${String(grade.developmentTarget)} ${unit}`,
  };
  const was = new Map(before.map((grade) => [grade.id, grade]));
  const is = new Map(after.flatMap((grade) => (grade.id === null ? [] : [[grade.id, grade]])));
  return Object.fromEntries(
    Object.entries(words).flatMap(([column, say]) => {
      const lines = (
        grades: readonly GradeInput[],
        others: ReadonlyMap<string | null, GradeInput>,
      ) =>
        grades.flatMap((grade) => {
          const other = others.get(grade.id);
          return other !== undefined && say(other) === say(grade)
            ? []
            : [`${grade.name}: ${say(grade)}`];
        });
      const [gone, now] = [lines(before, is), lines(after, was)];
      return gone.length + now.length === 0
        ? []
        : [[`membership.grade.${column}`, { before: auditLines(gone), after: auditLines(now) }]];
    }),
  );
}

export function settingsHandlers(deps: MembershipDependencies) {
  const { refuse, field } = helpers(deps);

  /**
   * What prices are in: the organisation's own currency, until someone has
   * been asked for money. From then on it stays as it was, so that amounts
   * which are added together are always in one currency.
   */
  async function pricedIn(tx: Tx, rules: RulesRow | null): Promise<string> {
    if (rules !== null) {
      const asked = await membershipDb(tx)
        .selectFrom('membership.charge')
        .select('id')
        .limit(1)
        .executeTakeFirst();
      if (asked !== undefined) return rules.currency;
    }
    return currencyOf(tx);
  }

  async function toSettings(tx: Tx): Promise<Settings> {
    const rules = await readRules(tx);
    const currency = await pricedIn(tx, rules);
    const forms = (await deps.forms.options(tx)).map(({ id, name }) => ({ id, name }));
    if (rules === null) {
      return {
        setUp: false,
        updatedAt: null,
        currency,
        rules: suggestedSettings.rules,
        grades: suggestedSettings.grades.map((grade) => ({ ...grade, id: NEW, members: 0 })),
        lists: suggestedSettings.lists.map((item) => ({ ...item, id: NEW })),
        forms,
      };
    }
    const members = new Map(
      (
        await membershipDb(tx)
          .selectFrom('membership.member')
          .select((eb) => ['grade_id', eb.fn.countAll<string>().as('n')])
          .where('status', 'in', ['applying', 'member'])
          .groupBy('grade_id')
          .execute()
      ).map((row) => [row.grade_id, Number(row.n)]),
    );
    return {
      setUp: true,
      updatedAt: iso(rules.updated_at),
      currency,
      rules: toRules(rules),
      grades: (await readGrades(tx))
        .filter((grade) => !grade.archived)
        .map((grade): Grade => ({ ...toGradeInput(grade), members: members.get(grade.id) ?? 0 })),
      lists: (await readLists(tx))
        .filter((item) => item.archived_at === null)
        .map(({ id, list, name }) => ({ id, list: list as ListName, name })),
      forms,
    };
  }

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

  async function write(tx: Tx, context: MembershipContext, input: SettingsInput, id: string) {
    const by = context.membership.id;
    await writeList<GradeInput>(tx, by, 'membership.grade', input.grades, (grade, position) => ({
      name: grade.name,
      who: grade.who,
      summary: grade.summary,
      criteria: grade.criteria,
      post_nominals: grade.postNominals,
      price_minor: grade.priceMinor,
      joining_minor: grade.joiningMinor,
      months: grade.months,
      open: grade.open,
      form_id: grade.formId,
      development_target: grade.developmentTarget,
      position,
    }));
    await writeList<ListItemInput>(
      tx,
      by,
      'membership.list_item',
      input.lists,
      (item, position) => ({
        ...(item.id === null ? { list: item.list } : {}),
        name: item.name,
        position,
      }),
    );
    await deps.recordConfig(tx, by, 'membership.setting', id, input);
  }

  async function getMembershipSettings({ tx }: Args<unknown>): Promise<Settings> {
    return toSettings(tx);
  }

  /** The same members membership.clear_due_writing() finds, but for a legal hold, which is not said here. */
  async function countMembersToClear({
    tx,
    input,
  }: Args<{ query: { years: number } }>): Promise<Keeping> {
    const row = await membershipDb(tx)
      .selectFrom('membership.member as m')
      .select((eb) => [
        eb.fn.countAll<string>().as('members'),
        eb.fn
          .countAll<string>()
          .filterWhere((where) =>
            where.or([
              where.exists(
                where
                  .selectFrom('membership.charge as c')
                  .select('c.id')
                  .whereRef('c.member_id', '=', 'm.id')
                  .where('c.status', '=', 'open'),
              ),
              where.exists(
                where
                  .selectFrom('membership.application as a')
                  .select('a.id')
                  .whereRef('a.member_id', '=', 'm.id')
                  .where('a.status', 'in', ['waiting', 'asked']),
              ),
            ]),
          )
          .as('unsettled'),
      ])
      .where('m.status', 'in', ['lapsed', 'left', 'refused'])
      .where((eb) => {
        const stopped = eb.fn<string | null>('membership.stopped_on', ['m.tenant_id', 'm.id']);
        return eb.and([
          eb(
            stopped,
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
          eb.or([
            eb('m.cleared_at', 'is', null),
            eb(eb.cast<string>('m.cleared_at', 'date'), '<=', stopped),
          ]),
          eb.not(
            eb.fn<boolean>('party.is_erased', [
              'm.tenant_id',
              eb.fn.coalesce('m.person_id', 'm.organisation_id'),
            ]),
          ),
        ]);
      })
      .executeTakeFirstOrThrow();
    return { members: Number(row.members), unsettled: Number(row.unsettled) };
  }

  async function setUpMembership({ tx, context }: Args<unknown>): Promise<Settings> {
    const by = context.membership.id;
    const currency = await currencyOf(tx);
    const made = await membershipDb(tx)
      .insertInto('membership.setting')
      .values((eb) => ({
        tenant_id: tenant(eb),
        currency,
        ...ruleValues(suggestedSettings),
        created_by: by,
        updated_by: by,
      }))
      .onConflict((oc) => oc.column('tenant_id').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (made === undefined) throw refuse('alreadySetUp');
    await write(tx, context, suggestedSettings, made.id);
    await context.audit.record({ action: 'membership.setting.set_up', entityId: made.id });
    return toSettings(tx);
  }

  async function saveMembershipSettings({
    tx,
    context,
    input,
  }: Args<{ body: SettingsInput }>): Promise<Settings> {
    const { body } = input;
    const before = await toSettings(tx);
    if (!before.setUp) throw refuse('notSetUp');
    const kept = new Set(body.grades.map((grade) => grade.id));
    if (before.grades.some((grade) => grade.members > 0 && !kept.has(grade.id))) {
      throw refuse('gradeInUse');
    }
    for (const [index, { formId }] of body.grades.entries()) {
      // A form a grade already asks for may have closed since, and stays until someone changes it.
      if (formId === null || before.grades.some((grade) => grade.formId === formId)) continue;
      if (!(await deps.forms.takes(tx, formId))) {
        throw field(`grades.${String(index)}.formId`, 'noForm');
      }
    }
    const row = await membershipDb(tx)
      .updateTable('membership.setting')
      .set({
        ...ruleValues(body),
        currency: before.currency,
        updated_by: context.membership.id,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await write(tx, context, body, row.id);
    const changed = (
      [
        ['year_kind', 'yearKind'],
        ['year_month', 'yearMonth'],
        ['part_year', 'partYear'],
        ['starts_when_paid', 'startsWhenPaid'],
        ['pay_days', 'payDays'],
        ['renew_days', 'renewDays'],
        ['grace_days', 'graceDays'],
        ['needs_approval', 'needsApproval'],
        ['emails_members', 'emailsMembers'],
        ['directory', 'directory'],
        ['development', 'development'],
        ['development_month', 'developmentMonth'],
        ['keep_years', 'keepYears'],
        ['certificates', 'certificates'],
      ] as const
    ).filter(([, rule]) => before.rules[rule] !== body.rules[rule]);
    await context.audit.record({
      action: 'membership.setting.changed',
      entityId: row.id,
      changes: {
        ...Object.fromEntries(
          changed.map(([column, rule]) => [
            `membership.setting.${column}`,
            { before: before.rules[rule], after: body.rules[rule] },
          ]),
        ),
        ...gradeChanges(before.grades, body.grades, {
          currency: before.currency,
          unit: before.rules.developmentUnit,
        }),
      },
    });
    return toSettings(tx);
  }

  return { getMembershipSettings, countMembersToClear, setUpMembership, saveMembershipSettings };
}
