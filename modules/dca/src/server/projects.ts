// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The project routes' handlers. The API has already checked the route's
// contract, the session, the permission and that Activities is on. Every
// change answers with the whole project, so a page shows what it now is.

import { withholdsNames, type OutsideCaller } from '@pixel-scientists/domain/api';
import type { AuditChanges } from '@pixel-scientists/db';
import {
  currencyOf,
  formatMoney,
  searchPattern,
  type Currency,
} from '@pixel-scientists/domain/platform';

import {
  byCategory,
  COSTS_PAGE_SIZE,
  dcaMessages,
  dcaRefusals,
  projectFigures,
  projectMonths,
  PROJECTS_PAGE_SIZE,
  type BudgetInput,
  type CostInput,
  type CostList,
  type CurrencyTotals,
  type DcaChoices,
  type DcaSettings,
  type MilestoneInput,
  type PartnerInput,
  type Project,
  type ProjectChoices,
  type ProjectInput,
  type ProjectList,
  type ProjectRow,
  type ProjectShow,
  type Staff,
  type TeamInput,
  type WordList,
} from '../contracts/index.ts';
import {
  changesBetween,
  dcaDb,
  fieldProblem,
  iso,
  isoOrNull,
  matches,
  pageOf,
  refusing,
  type Args,
  type DcaDependencies,
  type Tx,
} from './context.ts';
import { readDocuments } from './documents.ts';
import { mayUse, readSettings, stageOf, wordOf } from './settings.ts';
import { readWork, type ProjectFacts, type Work } from './work.ts';

export interface ProjectParams {
  readonly params: { readonly projectId: string };
}

export interface ListQuery {
  readonly q: string;
  readonly show: ProjectShow;
  readonly stage: string;
  readonly kind: string;
  readonly activity: string;
  readonly page: number;
}

/** In words, so an audit event names the field and never its value. */
const UNKEPT = ['summary', 'close_note'];

interface StoredLine {
  readonly category_key: string;
  readonly description: string;
  readonly amount_minor: number | string;
}

/** An event holds 64 KB, and a budget 200 lines. */
const LONGEST_LINES = 25_000;

/** The budget lines that changed, before and after, in words, so the history says which moved. */
function movedLines(
  settings: DcaSettings,
  currency: Currency,
  before: readonly StoredLine[],
  after: readonly StoredLine[],
): AuditChanges {
  const said = (rows: readonly StoredLine[], full: boolean) =>
    rows.map(({ category_key: key, description, amount_minor: amount }) =>
      [
        wordOf(settings, 'costCategories', key).label,
        ...(full && description !== '' ? [`(${description})`] : []),
        formatMoney({ amountMinor: Number(amount), currency }),
      ].join(' '),
    );
  const without = (lines: readonly string[], others: readonly string[]) => {
    const left = [...others];
    return lines.filter((line) => {
      const at = left.indexOf(line);
      if (at !== -1) left.splice(at, 1);
      return at === -1;
    });
  };
  const moved = (full: boolean) => {
    const [had, has] = [said(before, full), said(after, full)];
    return { before: without(had, has), after: without(has, had) };
  };
  const all = moved(true);
  if (all.before.length + all.after.length === 0) return {};
  const long = Buffer.byteLength(JSON.stringify(all)) > LONGEST_LINES;
  return { 'dca.budget_line.description': long ? moved(false) : all };
}

/** What a removed row said, by column. */
const gone = (table: string, row: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(row).map(([column, before]) => [`${table}.${column}`, { before, after: null }]),
  );

export const isLate = (milestone: { dueOn: string; doneOn: string | null }, today: string) =>
  milestone.doneOn === null && milestone.dueOn < today;

export const lateMilestones = (project: ProjectFacts, today: string) =>
  project.milestones.filter((milestone) => isLate(milestone, today)).length;

export const isOver = (project: ProjectFacts) => (project.figures.leftMinor ?? 0) < 0;

/** The figures of several projects, one for each currency. */
export function totalsOf(projects: readonly ProjectFacts[]): CurrencyTotals[] {
  const codes = [...new Set(projects.map((project) => project.currency))].toSorted();
  return codes.map((code) => {
    const own = projects.filter((project) => project.currency === code);
    return {
      currency: currencyOf(code),
      projects: own.length,
      ...projectFigures(
        own.flatMap((project) => project.budget),
        own.flatMap((project) => project.flows),
      ),
    };
  });
}

export function toRow(
  { settings, today }: Work,
  project: ProjectFacts,
  names: ReadonlyMap<string, string | null>,
): ProjectRow {
  const next = project.milestones.find((milestone) => milestone.doneOn === null);
  return {
    id: project.id,
    reference: project.reference,
    name: project.name,
    kind: wordOf(settings, 'kinds', project.kindKey),
    stage: stageOf(settings, project.stageKey),
    activity:
      project.activityKey === null ? null : wordOf(settings, 'activities', project.activityKey),
    lead: project.leadId === null ? null : staffOf(names, project.leadId),
    startsOn: project.startsOn,
    endsOn: project.endsOn,
    currency: currencyOf(project.currency),
    figures: project.figures,
    next:
      next === undefined ? null : { name: next.name, dueOn: next.dueOn, late: isLate(next, today) },
    milestonesLate: lateMilestones(project, today),
    closedAt: isoOrNull(project.closedAt),
  };
}

export const staffOf = (names: ReadonlyMap<string, string | null>, id: string): Staff => ({
  membershipId: id,
  name: names.get(id) ?? null,
});

export function projectHandlers(deps: DcaDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, dcaRefusals);

  async function readProject(tx: Tx, projectId: string): Promise<Project> {
    const work = await readWork(deps, tx, projectId);
    const facts = work.projects.get(projectId);
    if (facts === undefined) throw deps.notFound();
    const { settings, today } = work;
    const db = dcaDb(tx);
    const row = await db
      .selectFrom('dca.project')
      .select([
        'summary',
        'close_note',
        'framework_ids',
        'budget_set_at',
        'created_at',
        'updated_at',
      ])
      .where('id', '=', projectId)
      .executeTakeFirstOrThrow();
    const milestones = await db
      .selectFrom('dca.milestone')
      .select((eb) => [
        'id',
        'name',
        eb.cast<string>('due_on', 'text').as('due_on'),
        eb.cast<string | null>('done_on', 'text').as('done_on'),
        'note',
        'updated_at',
      ])
      .where('project_id', '=', projectId)
      .orderBy('due_on')
      .orderBy('id')
      .execute();
    const team = await db
      .selectFrom('dca.team_member')
      .select((eb) => [
        'id',
        'membership_id',
        'role_key',
        eb.cast<string | null>('from_on', 'text').as('from_on'),
        eb.cast<string | null>('to_on', 'text').as('to_on'),
      ])
      .where('project_id', '=', projectId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    const partners = await db
      .selectFrom('dca.partner')
      .select((eb) => [
        'id',
        'party_id',
        'role_key',
        'note',
        eb.cast<string | null>('from_on', 'text').as('from_on'),
        eb.cast<string | null>('to_on', 'text').as('to_on'),
      ])
      .where('project_id', '=', projectId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    const budget = await db
      .selectFrom('dca.budget_line')
      .select(['id', 'category_key', 'description', 'amount_minor'])
      .where('project_id', '=', projectId)
      .orderBy('position')
      .execute();
    const count = async (
      table: 'dca.purchase' | 'dca.contract' | 'dca.cost' | 'dca.support',
    ): Promise<number> => {
      const { total } = await db
        .selectFrom(table)
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .where('project_id', '=', projectId)
        .executeTakeFirstOrThrow();
      return Number(total);
    };
    const names = await deps.memberNames(tx, [
      ...(facts.leadId === null ? [] : [facts.leadId]),
      ...team.map((member) => member.membership_id),
    ]);
    const parties = await deps.partyNames(
      tx,
      partners.map((partner) => partner.party_id),
    );
    const known = new Map((await deps.frameworks(tx)).map(({ id, name }) => [id, name]));
    return {
      ...toRow(work, facts, names),
      summary: row.summary,
      closeNote: row.close_note,
      frameworkIds: row.framework_ids,
      frameworks: row.framework_ids.flatMap((id) => {
        const name = known.get(id);
        return name === undefined ? [] : [{ id, name }];
      }),
      milestones: milestones.map((milestone) => ({
        id: milestone.id,
        name: milestone.name,
        dueOn: milestone.due_on,
        doneOn: milestone.done_on,
        note: milestone.note,
        late: milestone.done_on === null && milestone.due_on < today,
        updatedAt: iso(milestone.updated_at),
      })),
      team: team.map((member) => ({
        id: member.id,
        member: staffOf(names, member.membership_id),
        role: wordOf(settings, 'teamRoles', member.role_key),
        fromOn: member.from_on,
        toOn: member.to_on,
      })),
      partners: partners.map((partner) => ({
        id: partner.id,
        party: { id: partner.party_id, name: parties.get(partner.party_id) ?? '' },
        role: wordOf(settings, 'partnerRoles', partner.role_key),
        note: partner.note,
        fromOn: partner.from_on,
        toOn: partner.to_on,
      })),
      budget: budget.map((line) => ({
        id: line.id,
        category: wordOf(settings, 'costCategories', line.category_key),
        description: line.description,
        amountMinor: Number(line.amount_minor),
      })),
      budgetSetAt: row.budget_set_at === null ? null : iso(row.budget_set_at),
      categories: byCategory(
        facts.budget,
        facts.flows,
        settings.words.costCategories.map((entry) => entry.key),
      ).map(({ category, figures }) => ({
        category: wordOf(settings, 'costCategories', category),
        figures,
      })),
      months: projectMonths(facts.flows),
      documents: await readDocuments(deps, tx, { projectId }),
      counts: {
        purchases: await count('dca.purchase'),
        contracts: await count('dca.contract'),
        costs: await count('dca.cost'),
        support: await count('dca.support'),
      },
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  }

  const getProject = ({ tx, input }: Args<ProjectParams>) =>
    readProject(tx, input.params.projectId);

  async function listProjects({
    tx,
    context,
    input,
  }: Args<{ query: ListQuery }> & {
    readonly context: { readonly session: OutsideCaller };
  }): Promise<ProjectList> {
    const { q, show, stage, kind, activity, page } = input.query;
    const work = await readWork(deps, tx);
    const me = context.membership.id;
    const mine =
      show === 'mine'
        ? new Set(
            (
              await dcaDb(tx)
                .selectFrom('dca.team_member')
                .select('project_id')
                .where('membership_id', '=', me)
                .execute()
            ).map((row) => row.project_id),
          )
        : new Set<string>();
    const found = [...work.projects.values()]
      .filter((project) => stage === '' || project.stageKey === stage)
      .filter((project) => kind === '' || project.kindKey === kind)
      .filter((project) => activity === '' || project.activityKey === activity)
      .filter((project) => matches(q, project.name, project.reference))
      .filter((project) => {
        if (show === 'all') return true;
        if (show === 'closed') return project.closedAt !== null;
        if (project.closedAt !== null) return false;
        if (show === 'mine') return project.leadId === me || mine.has(project.id);
        if (show === 'late') return lateMilestones(project, work.today) > 0;
        if (show === 'over') return isOver(project);
        if (show === 'unbudgeted') return project.budget.length === 0;
        return show === 'open' || project.activityKey === null;
      });
    const shown = pageOf(found, page, PROJECTS_PAGE_SIZE);
    const names = withholdsNames(context.session)
      ? new Map<string, string>()
      : await deps.memberNames(
          tx,
          shown.rows.flatMap((project) => (project.leadId === null ? [] : [project.leadId])),
        );
    return {
      projects: shown.rows.map((project) => toRow(work, project, names)),
      total: found.length,
      page: shown.page,
      pageSize: PROJECTS_PAGE_SIZE,
      totals: totalsOf(found),
    };
  }

  async function listProjectChoices({ tx }: Args<unknown>): Promise<ProjectChoices> {
    const rows = await dcaDb(tx)
      .selectFrom('dca.project')
      .select(['id', 'reference', 'name', 'currency'])
      .where('closed_at', 'is', null)
      .orderBy((eb) => eb.fn('lower', ['name']))
      .orderBy('id')
      .execute();
    return { projects: rows.map((row) => ({ ...row, currency: currencyOf(row.currency) })) };
  }

  const currenciesOf = async (tx: Tx) => {
    const tenant = await dcaDb(tx)
      .selectFrom('app.tenant')
      .select(['base_currency', 'award_currencies'])
      .executeTakeFirstOrThrow();
    return [...new Set([tenant.base_currency, ...tenant.award_currencies])].map(currencyOf);
  };

  async function getDcaChoices({ tx }: Args<unknown>): Promise<DcaChoices> {
    const ids = await deps.staff(tx);
    const names = await deps.memberNames(tx, ids);
    const references = await dcaDb(tx)
      .selectFrom('dca.project')
      .select('reference')
      .orderBy('created_at', 'desc')
      .orderBy('reference', 'desc')
      .execute();
    return {
      staff: ids
        .map((id) => staffOf(names, id))
        .toSorted((a, b) => (a.name ?? '').localeCompare(b.name ?? '')),
      currencies: await currenciesOf(tx),
      frameworks: [...(await deps.frameworks(tx))],
      programmes: [...(await deps.programmes(tx))],
      nextReference: nextReference(references.map((row) => row.reference)),
      payments: await deps.payments.on(tx),
      funds: await deps.fundsOn(tx),
    };
  }

  /** Each word is one the organisation still uses, unless the project already has it. */
  async function check(
    tx: Tx,
    body: ProjectInput,
    had: {
      kind_key: string;
      stage_key: string;
      activity_key: string | null;
      lead_id: string | null;
      framework_ids: string[];
    } | null,
  ) {
    const settings = await readSettings(tx);
    if (!mayUse(settings, 'kinds', body.kindKey, had?.kind_key)) {
      throw field('kindKey', dcaMessages.kind);
    }
    if (!mayUse(settings, 'stages', body.stageKey, had?.stage_key)) {
      throw field('stageKey', dcaMessages.stage);
    }
    if (
      body.activityKey !== null &&
      !mayUse(settings, 'activities', body.activityKey, had?.activity_key)
    ) {
      throw field('activityKey', dcaMessages.activity);
    }
    if (body.leadId !== null && body.leadId !== had?.lead_id) {
      if (!(await deps.staff(tx)).includes(body.leadId)) throw field('leadId', dcaMessages.lead);
    }
    const added = body.frameworkIds.filter((id) => had?.framework_ids.includes(id) !== true);
    if (added.length > 0) {
      const known = new Set((await deps.frameworks(tx)).map(({ id }) => id));
      if (added.some((id) => !known.has(id))) {
        throw field('frameworkIds', dcaMessages.frameworks);
      }
    }
  }

  const written = (body: ProjectInput) => ({
    reference: body.reference,
    name: body.name,
    summary: body.summary,
    kind_key: body.kindKey,
    stage_key: body.stageKey,
    activity_key: body.activityKey,
    lead_id: body.leadId,
    starts_on: body.startsOn,
    ends_on: body.endsOn,
    framework_ids: [...body.frameworkIds],
  });

  async function createProject({
    tx,
    context,
    input,
  }: Args<{ body: ProjectInput }>): Promise<Project> {
    const { body } = input;
    await check(tx, body, null);
    if (!(await currenciesOf(tx)).includes(body.currency)) {
      throw field('currency', dcaMessages.currency);
    }
    const values = { ...written(body), currency: body.currency };
    const { id } = await refused(() =>
      dcaDb(tx)
        .insertInto('dca.project')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...values,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'dca.project.created',
      entityId: id,
      changes: changesBetween('dca.project', {}, values, UNKEPT),
    });
    return readProject(tx, id);
  }

  /** The project, locked, and still open. */
  async function locked(tx: Tx, projectId: string) {
    const row = await dcaDb(tx)
      .selectFrom('dca.project')
      .select((eb) => [
        'id',
        'reference',
        'name',
        'summary',
        'kind_key',
        'stage_key',
        'activity_key',
        'lead_id',
        eb.cast<string | null>('starts_on', 'text').as('starts_on'),
        eb.cast<string | null>('ends_on', 'text').as('ends_on'),
        'currency',
        'framework_ids',
        'closed_at',
      ])
      .where('id', '=', projectId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function open(tx: Tx, projectId: string) {
    const row = await locked(tx, projectId);
    if (row.closed_at !== null) throw deps.refuse(409, dcaRefusals.projectClosed);
    return row;
  }

  async function updateProject({
    tx,
    context,
    input,
  }: Args<ProjectParams & { body: ProjectInput }>): Promise<Project> {
    const { projectId } = input.params;
    const before = await open(tx, projectId);
    // Its amounts are all in its currency, so that is chosen once.
    if (input.body.currency !== before.currency) throw field('currency', dcaMessages.currency);
    await check(tx, input.body, before);
    const values = written(input.body);
    const changes = changesBetween('dca.project', before, values, UNKEPT);
    if (Object.keys(changes).length > 0) {
      await refused(() =>
        dcaDb(tx)
          .updateTable('dca.project')
          .set({ ...values, updated_by: context.membership.id })
          .where('id', '=', projectId)
          .execute(),
      );
      await context.audit.record({ action: 'dca.project.changed', entityId: projectId, changes });
    }
    return readProject(tx, projectId);
  }

  async function closeProject({
    tx,
    context,
    input,
  }: Args<ProjectParams & { body: { note: string } }>): Promise<Project> {
    const { projectId } = input.params;
    await open(tx, projectId);
    await refused(() =>
      dcaDb(tx)
        .updateTable('dca.project')
        .set({
          // The database sets the time itself.
          closed_at: new Date(),
          closed_by: context.membership.id,
          close_note: input.body.note,
          updated_by: context.membership.id,
        })
        .where('id', '=', projectId)
        .execute(),
    );
    await context.audit.record({ action: 'dca.project.closed', entityId: projectId });
    return readProject(tx, projectId);
  }

  async function reopenProject({ tx, context, input }: Args<ProjectParams>): Promise<Project> {
    const { projectId } = input.params;
    const row = await locked(tx, projectId);
    if (row.closed_at !== null) {
      await dcaDb(tx)
        .updateTable('dca.project')
        .set({ closed_at: null, closed_by: null, updated_by: context.membership.id })
        .where('id', '=', projectId)
        .execute();
      await context.audit.record({ action: 'dca.project.reopened', entityId: projectId });
    }
    return readProject(tx, projectId);
  }

  /** A key the organisation still uses, or one already on this record. */
  async function word(tx: Tx, list: WordList, key: string, name: string, had?: string) {
    const settings: DcaSettings = await readSettings(tx);
    const message = list === 'costCategories' ? dcaMessages.category : dcaMessages.role;
    if (!mayUse(settings, list, key, had)) throw field(name, message);
  }

  async function setProjectBudget({
    tx,
    context,
    input,
  }: Args<ProjectParams & { body: BudgetInput }>): Promise<Project> {
    const { projectId } = input.params;
    const { lines } = input.body;
    const { currency } = await open(tx, projectId);
    const db = dcaDb(tx);
    const before = await db
      .selectFrom('dca.budget_line')
      .select(['category_key', 'description', 'amount_minor'])
      .where('project_id', '=', projectId)
      .orderBy('position')
      .execute();
    const had = new Set(before.map((line) => line.category_key));
    const settings = await readSettings(tx);
    lines.forEach((line, index) => {
      const known = had.has(line.categoryKey) ? line.categoryKey : null;
      if (!mayUse(settings, 'costCategories', line.categoryKey, known)) {
        throw field(`lines.${String(index)}.categoryKey`, dcaMessages.category);
      }
    });
    await db.deleteFrom('dca.budget_line').where('project_id', '=', projectId).execute();
    if (lines.length > 0) {
      await db
        .insertInto('dca.budget_line')
        .values((eb) =>
          lines.map((line, position) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            project_id: projectId,
            category_key: line.categoryKey,
            description: line.description,
            amount_minor: line.amountMinor,
            position,
            created_by: context.membership.id,
          })),
        )
        .execute();
    }
    // On the project, since a budget can be saved with no lines at all.
    await db
      .updateTable('dca.project')
      .set((eb) => ({ budget_set_at: eb.fn<Date>('now') }))
      .where('id', '=', projectId)
      .execute();
    const now = lines.map((line) => ({
      category_key: line.categoryKey,
      description: line.description,
      amount_minor: line.amountMinor,
    }));
    const total = (rows: readonly number[]) => rows.reduce((sum, amount) => sum + amount, 0);
    await context.audit.record({
      action: 'dca.project.budget_set',
      entityId: projectId,
      changes: {
        'dca.budget_line.amount_minor': {
          before: total(before.map((line) => Number(line.amount_minor))),
          after: total(lines.map((line) => line.amountMinor)),
        },
        ...movedLines(settings, currencyOf(currency), before, now),
      },
    });
    return readProject(tx, projectId);
  }

  async function notAfterToday(
    tx: Tx,
    day: string | null,
    name: string,
    message: (typeof dcaMessages)[keyof typeof dcaMessages],
  ) {
    if (day !== null && day > (await deps.today(tx))) throw field(name, message);
  }

  const milestoneValues = (body: MilestoneInput) => ({
    name: body.name,
    due_on: body.dueOn,
    done_on: body.doneOn,
    note: body.note,
  });

  async function addMilestone({
    tx,
    context,
    input,
  }: Args<ProjectParams & { body: MilestoneInput }>): Promise<Project> {
    const { projectId } = input.params;
    await open(tx, projectId);
    await notAfterToday(tx, input.body.doneOn, 'doneOn', dcaMessages.milestoneDone);
    const values = milestoneValues(input.body);
    const { id } = await dcaDb(tx)
      .insertInto('dca.milestone')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        project_id: projectId,
        ...values,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'dca.project.milestone_added',
      entityId: projectId,
      changes: {
        'dca.milestone.id': { after: id },
        ...changesBetween('dca.milestone', {}, values, ['note']),
      },
    });
    return readProject(tx, projectId);
  }

  async function updateMilestone({
    tx,
    context,
    input,
  }: Args<{
    params: { projectId: string; milestoneId: string };
    body: MilestoneInput;
  }>): Promise<Project> {
    const { projectId, milestoneId } = input.params;
    await open(tx, projectId);
    const db = dcaDb(tx);
    const before = await db
      .selectFrom('dca.milestone')
      .select((eb) => [
        'name',
        eb.cast<string>('due_on', 'text').as('due_on'),
        eb.cast<string | null>('done_on', 'text').as('done_on'),
        'note',
      ])
      .where('id', '=', milestoneId)
      .where('project_id', '=', projectId)
      .executeTakeFirst();
    if (before === undefined) throw deps.notFound();
    await notAfterToday(tx, input.body.doneOn, 'doneOn', dcaMessages.milestoneDone);
    const values = milestoneValues(input.body);
    const changes = changesBetween('dca.milestone', before, values, ['note']);
    if (Object.keys(changes).length > 0) {
      await db
        .updateTable('dca.milestone')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', milestoneId)
        .execute();
      await context.audit.record({
        action: 'dca.project.milestone_changed',
        entityId: projectId,
        changes: { 'dca.milestone.id': { after: milestoneId }, ...changes },
        ...(before.note === values.note ? {} : { earlier: { 'dca.milestone.note': before.note } }),
      });
    }
    return readProject(tx, projectId);
  }

  /** Takes one row out from under an open project. What it was goes in the project's history. */
  async function removeFrom(
    tx: Tx,
    projectId: string,
    table: 'dca.milestone' | 'dca.team_member' | 'dca.partner',
    id: string,
  ): Promise<void> {
    await dcaDb(tx)
      .deleteFrom(table)
      .where('id', '=', id)
      .where('project_id', '=', projectId)
      .execute();
  }

  async function removeMilestone({
    tx,
    context,
    input,
  }: Args<{ params: { projectId: string; milestoneId: string } }>): Promise<Project> {
    const { projectId, milestoneId } = input.params;
    await open(tx, projectId);
    const row = await dcaDb(tx)
      .selectFrom('dca.milestone')
      .select((eb) => [
        'name',
        eb.cast<string>('due_on', 'text').as('due_on'),
        eb.cast<string | null>('done_on', 'text').as('done_on'),
        'note',
      ])
      .where('id', '=', milestoneId)
      .where('project_id', '=', projectId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const { note, ...facts } = row;
    await removeFrom(tx, projectId, 'dca.milestone', milestoneId);
    await context.audit.record({
      action: 'dca.project.milestone_removed',
      entityId: projectId,
      changes: { 'dca.milestone.id': { before: milestoneId }, ...gone('dca.milestone', facts) },
      earlier: { 'dca.milestone.note': note },
    });
    return readProject(tx, projectId);
  }

  async function removeTeamMember({
    tx,
    context,
    input,
  }: Args<{ params: { projectId: string; teamMemberId: string } }>): Promise<Project> {
    const { projectId, teamMemberId } = input.params;
    await open(tx, projectId);
    const row = await dcaDb(tx)
      .selectFrom('dca.team_member')
      .select((eb) => [
        'membership_id',
        'role_key',
        eb.cast<string | null>('from_on', 'text').as('from_on'),
        eb.cast<string | null>('to_on', 'text').as('to_on'),
      ])
      .where('id', '=', teamMemberId)
      .where('project_id', '=', projectId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    await removeFrom(tx, projectId, 'dca.team_member', teamMemberId);
    await context.audit.record({
      action: 'dca.project.member_removed',
      entityId: projectId,
      changes: {
        'dca.team_member.id': { before: teamMemberId },
        ...gone('dca.team_member', row),
      },
    });
    return readProject(tx, projectId);
  }

  async function removePartner({
    tx,
    context,
    input,
  }: Args<{ params: { projectId: string; partnerId: string } }>): Promise<Project> {
    const { projectId, partnerId } = input.params;
    await open(tx, projectId);
    const row = await dcaDb(tx)
      .selectFrom('dca.partner')
      .select((eb) => [
        'party_id',
        'role_key',
        eb.cast<string | null>('from_on', 'text').as('from_on'),
        eb.cast<string | null>('to_on', 'text').as('to_on'),
        'note',
      ])
      .where('id', '=', partnerId)
      .where('project_id', '=', projectId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const { party_id: partyId, note, ...facts } = row;
    const names = await deps.partyNames(tx, [partyId]);
    await removeFrom(tx, projectId, 'dca.partner', partnerId);
    await context.audit.record({
      action: 'dca.project.partner_removed',
      entityId: projectId,
      subjectPartyId: partyId,
      changes: { 'dca.partner.id': { before: partnerId }, ...gone('dca.partner', facts) },
      // A partner may be a person, so their name is kept where an erasure reaches it.
      earlier: {
        'dca.partner.party_id': names.get(partyId) ?? null,
        'dca.partner.note': note,
      },
    });
    return readProject(tx, projectId);
  }

  async function addTeamMember({
    tx,
    context,
    input,
  }: Args<ProjectParams & { body: TeamInput }>): Promise<Project> {
    const { projectId } = input.params;
    const { membershipId, roleKey, fromOn, toOn } = input.body;
    await open(tx, projectId);
    await word(tx, 'teamRoles', roleKey, 'roleKey');
    if (!(await deps.staff(tx)).includes(membershipId)) {
      throw field('membershipId', dcaMessages.member);
    }
    await refused(() =>
      dcaDb(tx)
        .insertInto('dca.team_member')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          project_id: projectId,
          membership_id: membershipId,
          role_key: roleKey,
          from_on: fromOn,
          to_on: toOn,
          created_by: context.membership.id,
        }))
        .execute(),
    );
    await context.audit.record({
      action: 'dca.project.member_added',
      entityId: projectId,
      changes: {
        'dca.team_member.membership_id': { after: membershipId },
        'dca.team_member.role_key': { after: roleKey },
      },
    });
    return readProject(tx, projectId);
  }

  async function addPartner({
    tx,
    context,
    input,
  }: Args<ProjectParams & { body: PartnerInput }>): Promise<Project> {
    const { projectId } = input.params;
    const { partyId, roleKey, note, fromOn, toOn } = input.body;
    await open(tx, projectId);
    await word(tx, 'partnerRoles', roleKey, 'roleKey');
    if (!(await deps.partyNames(tx, [partyId])).has(partyId)) {
      throw field('partyId', dcaMessages.partner);
    }
    const { id } = await refused(() =>
      dcaDb(tx)
        .insertInto('dca.partner')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          project_id: projectId,
          party_id: partyId,
          role_key: roleKey,
          note,
          from_on: fromOn,
          to_on: toOn,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'dca.project.partner_added',
      entityId: projectId,
      subjectPartyId: partyId,
      changes: {
        'dca.partner.id': { after: id },
        'dca.partner.role_key': { after: roleKey },
      },
    });
    return readProject(tx, projectId);
  }

  async function listCosts({
    tx,
    input,
  }: Args<
    ProjectParams & { query: { q: string; category: string; page: number } }
  >): Promise<CostList> {
    const { projectId } = input.params;
    const { q, category, page } = input.query;
    const db = dcaDb(tx);
    const project = await db
      .selectFrom('dca.project')
      .select('currency')
      .where('id', '=', projectId)
      .executeTakeFirst();
    if (project === undefined) throw deps.notFound();
    const settings = await readSettings(tx);
    let query = db.selectFrom('dca.cost').where('project_id', '=', projectId);
    if (category !== '') query = query.where('category_key', '=', category);
    if (q !== '') {
      const words = searchPattern(q);
      query = query.where((eb) =>
        eb.or([eb('description', '~*', words), eb('reference', '~*', words)]),
      );
    }
    const { count } = await query
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .executeTakeFirstOrThrow();
    const total = Number(count);
    const shown = Math.min(page, Math.max(1, Math.ceil(total / COSTS_PAGE_SIZE)));
    const rows = await query
      .select((eb) => [
        'id',
        'category_key',
        'description',
        eb.cast<string>('spent_on', 'text').as('spent_on'),
        'amount_minor',
        'reference',
        'status',
        'created_by',
      ])
      .orderBy('spent_on', 'desc')
      .orderBy('id')
      .limit(COSTS_PAGE_SIZE)
      .offset((shown - 1) * COSTS_PAGE_SIZE)
      .execute();
    const names = await deps.memberNames(
      tx,
      rows.map((row) => row.created_by),
    );
    return {
      costs: rows.map((row) => ({
        id: row.id,
        category: wordOf(settings, 'costCategories', row.category_key),
        description: row.description,
        spentOn: row.spent_on,
        amountMinor: Number(row.amount_minor),
        reference: row.reference,
        recordedBy: names.get(row.created_by) ?? null,
        voided: row.status === 'voided',
      })),
      currency: currencyOf(project.currency),
      total,
      page: shown,
      pageSize: COSTS_PAGE_SIZE,
    };
  }

  async function recordCost({
    tx,
    context,
    input,
  }: Args<ProjectParams & { body: CostInput }>): Promise<Project> {
    const { projectId } = input.params;
    const { categoryKey, description, spentOn, amountMinor, reference } = input.body;
    const project = await open(tx, projectId);
    await word(tx, 'costCategories', categoryKey, 'categoryKey');
    await notAfterToday(tx, spentOn, 'spentOn', dcaMessages.costDate);
    if (project.starts_on !== null && spentOn < project.starts_on) {
      throw field('spentOn', dcaMessages.costBeforeStart);
    }
    const values = {
      category_key: categoryKey,
      description,
      spent_on: spentOn,
      amount_minor: amountMinor,
      reference,
    };
    const { id } = await dcaDb(tx)
      .insertInto('dca.cost')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        project_id: projectId,
        ...values,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'dca.project.cost_recorded',
      entityId: projectId,
      changes: {
        'dca.cost.id': { after: id },
        ...changesBetween('dca.cost', {}, values, ['description']),
      },
    });
    return readProject(tx, projectId);
  }

  async function voidCost({
    tx,
    context,
    input,
  }: Args<{ params: { projectId: string; costId: string } }>): Promise<Project> {
    const { projectId, costId } = input.params;
    await open(tx, projectId);
    const gone = await refused(() =>
      dcaDb(tx)
        .updateTable('dca.cost')
        // The database sets the time itself.
        .set({ status: 'voided', voided_at: new Date(), voided_by: context.membership.id })
        .where('id', '=', costId)
        .where('project_id', '=', projectId)
        .returning('amount_minor')
        .executeTakeFirst(),
    );
    if (gone === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'dca.project.cost_voided',
      entityId: projectId,
      changes: {
        'dca.cost.id': { before: costId },
        'dca.cost.amount_minor': { before: Number(gone.amount_minor) },
      },
    });
    return readProject(tx, projectId);
  }

  return {
    getDcaChoices,
    listProjects,
    listProjectChoices,
    createProject,
    getProject,
    updateProject,
    closeProject,
    reopenProject,
    setProjectBudget,
    addMilestone,
    updateMilestone,
    removeMilestone,
    addTeamMember,
    removeTeamMember,
    addPartner,
    removePartner,
    listCosts,
    recordCost,
    voidCost,
  };
}

/** The number at the end of the last reference, one on: P-014 is followed by P-015. */
export function nextReference(taken: readonly string[]): string {
  const used = new Set(taken);
  let next = taken[0] === undefined ? 'P-001' : after(taken[0]);
  while (used.has(next)) next = after(next);
  return next;
}

/** `P-009` gives `P-010`; one with no number at its end is given one. */
function after(last: string): string {
  const [, before = '', digits = ''] = /^(.*?)(\d{1,9})$/.exec(last) ?? [];
  return digits === ''
    ? `${last.slice(0, 57)}-2`
    : `${before}${String(Number(digits) + 1).padStart(digits.length, '0')}`;
}
