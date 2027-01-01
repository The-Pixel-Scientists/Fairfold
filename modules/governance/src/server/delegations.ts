// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The delegation routes' handlers, and `delegationFor`, which another
// tool's server calls through the API to ask who may approve an amount
// (ADR 0016). A rule is held by a role, a team or a board, never by a named
// person. With no rule for an approval, the answer is the default. A rule
// past its end date no longer counts (migration 0383).

import { idSchema } from '@pixel-scientists/domain';
import { currencyOf, offeredConsoleRoles, roles } from '@pixel-scientists/domain/platform';

import {
  DEFAULT_APPROVERS,
  DELEGATION_WARNING_DAYS,
  covers,
  inForce,
  governanceMessages,
  type DelegatedAction,
  type DelegationAnswer,
  type DelegationCheckQuery,
  type DelegationHolders,
  type DelegationRule,
  type DelegationRuleInput,
  type DelegationRuleList,
  type HolderKind,
} from '../contracts/index.ts';
import { readBoardRow } from './boards.ts';
import {
  changesBetween,
  fieldProblem,
  governanceDb,
  iso,
  type Args,
  type GovernanceDb,
  type GovernanceDependencies,
  type Tx,
} from './context.ts';

export interface RuleParams {
  readonly params: { readonly ruleId: string };
}

const columns = [
  'id',
  'duty',
  'action',
  'ceiling_minor',
  'currency',
  'approvers',
  'holder_kind',
  'holder_role',
  'holder_team_id',
  'holder_board_id',
  'note',
  'created_at',
  'updated_at',
] as const;

/** Every column, with the end date read as text (`YYYY-MM-DD`). */
const selectRules = (db: GovernanceDb) =>
  db
    .selectFrom('governance.delegation_rule')
    .select((eb) => [...columns, eb.cast<string | null>('ends_on', 'text').as('ends_on')]);

type RuleRow = Awaited<ReturnType<ReturnType<typeof selectRules>['executeTakeFirstOrThrow']>>;

/** The shipped roles a console member can hold, by code. */
const shippedRoles = offeredConsoleRoles.map((id) => ({ id, name: roles[id].label }));

/** Every role a console member can hold: the shipped ones, then the organisation's own (#1186). */
const consoleRoles = async (deps: Pick<GovernanceDependencies, 'ownRoles'>, tx: Tx) => [
  ...shippedRoles,
  ...(await deps.ownRoles(tx)),
];

const isId = (value: string): boolean => idSchema.safeParse(value).success;

const holderOf = (row: RuleRow): string =>
  row.holder_role ?? row.holder_team_id ?? row.holder_board_id ?? '';

/** The columns a rule's input writes: exactly the holder column its kind names. */
const written = (input: DelegationRuleInput) => ({
  duty: input.duty,
  action: input.action,
  ceiling_minor: input.ceilingMinor,
  approvers: input.approvers,
  holder_kind: input.holderKind,
  holder_role: input.holderKind === 'role' ? input.holder : null,
  holder_team_id: input.holderKind === 'team' ? input.holder : null,
  holder_board_id: input.holderKind === 'board' ? input.holder : null,
  note: input.note,
  ends_on: input.endsOn,
});

/** A row's values as `written` gives them, with the ceiling as a number. */
const stored = (row: RuleRow) => ({
  duty: row.duty,
  action: row.action,
  ceiling_minor: row.ceiling_minor === null ? null : Number(row.ceiling_minor),
  approvers: row.approvers,
  holder_kind: row.holder_kind,
  holder_role: row.holder_role,
  holder_team_id: row.holder_team_id,
  holder_board_id: row.holder_board_id,
  note: row.note,
  ends_on: row.ends_on,
});

/** A role of the organisation's own that it has since removed. */
const GONE_ROLE = 'A role no longer on record';

const DAY = 86_400_000;

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

type Deps = Pick<GovernanceDependencies, 'teams' | 'ownRoles' | 'today'>;

/** The funder's today, which a rule's days left are counted from. */
export const funderToday = (deps: Pick<GovernanceDependencies, 'today'>, tx: Tx) =>
  deps.today === undefined
    ? Promise.resolve(new Date().toISOString().slice(0, 10))
    : deps.today(tx);

/** Reads the names of who holds the rules, as they are now. */
async function namer(deps: Deps, tx: Tx, rows: readonly RuleRow[]) {
  const day = await funderToday(deps, tx);
  const teams = rows.some((row) => row.holder_kind === 'team') ? await deps.teams(tx) : [];
  const held = rows.some((row) => row.holder_kind === 'role') ? await consoleRoles(deps, tx) : [];
  const boardIds = rows.flatMap((row) => row.holder_board_id ?? []);
  const boards =
    boardIds.length === 0
      ? []
      : await governanceDb(tx)
          .selectFrom('governance.board')
          .select(['id', 'name'])
          .where('id', 'in', boardIds)
          .execute();
  const names = new Map([...held, ...teams, ...boards].map(({ id, name }) => [id, name] as const));
  return (row: RuleRow): DelegationRule => {
    const holder = holderOf(row);
    return {
      id: row.id,
      duty: row.duty,
      action: row.action as DelegatedAction | null,
      ceilingMinor: row.ceiling_minor === null ? null : Number(row.ceiling_minor),
      currency: currencyOf(row.currency),
      approvers: row.approvers,
      holderKind: row.holder_kind as HolderKind,
      holder,
      holderName: names.get(holder) ?? (row.holder_kind === 'role' ? GONE_ROLE : holder),
      note: row.note,
      endsOn: row.ends_on,
      daysLeft: row.ends_on === null ? null : daysBetween(day, row.ends_on),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  };
}

/**
 * Who may approve `action` for `amountMinor` in the transaction's tenant:
 * the rules in force whose ceiling covers the amount, or the default where
 * the organisation has set no rule for the action. Once every rule for an
 * action has ended, no one may approve it until one is renewed: authority
 * that has lapsed is not handed to the default. For another tool's server,
 * which the API hands this to.
 */
export async function delegationFor(
  deps: Deps,
  tx: Tx,
  action: DelegatedAction,
  amountMinor: number,
): Promise<DelegationAnswer> {
  const rows = await selectRules(governanceDb(tx))
    .where('action', '=', action)
    .orderBy((eb) => eb('ceiling_minor', 'is', null))
    .orderBy('ceiling_minor')
    .orderBy('id')
    .execute();
  if (rows.length === 0) return { source: 'default', approvers: DEFAULT_APPROVERS, rules: [] };
  const name = await namer(deps, tx, rows);
  return {
    source: 'rules',
    approvers: null,
    rules: rows.map(name).filter((rule) => inForce(rule) && covers(rule, amountMinor)),
  };
}

/**
 * Boards' names by id, archived ones included, for a screen that says which
 * board holds an approval's authority (#329). An id with no board is left out.
 */
export async function boardNames(
  tx: Tx,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const wanted = ids.filter(isId);
  if (wanted.length === 0) return new Map();
  const rows = await governanceDb(tx)
    .selectFrom('governance.board')
    .select(['id', 'name'])
    .where('id', 'in', wanted)
    .execute();
  return new Map(rows.map(({ id, name }) => [id, name]));
}

/**
 * The rules ending within DELEGATION_WARNING_DAYS of `day`, or ended, soonest
 * first: what Governance's overview asks someone to renew or remove.
 */
export async function delegationsEnding(deps: Deps, tx: Tx, day: string) {
  const rows = await selectRules(governanceDb(tx))
    .where('ends_on', 'is not', null)
    .where('ends_on', '<=', addDays(day, DELEGATION_WARNING_DAYS))
    .orderBy('ends_on')
    .orderBy((eb) => eb.fn('lower', ['duty']))
    .orderBy('id')
    .execute();
  return rows.map(await namer(deps, tx, rows));
}

export function delegationHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);

  async function readRule(tx: Tx, ruleId: string, lock = false): Promise<RuleRow> {
    const query = selectRules(governanceDb(tx)).where('id', '=', ruleId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  const toRule = async (tx: Tx, row: RuleRow) => (await namer(deps, tx, [row]))(row);

  /** The holder is one the tenant has now: a console role, a team or a board, neither archived. */
  async function checkHolder(tx: Tx, { holderKind, holder }: DelegationRuleInput) {
    const problem = field('holder', governanceMessages.holder);
    if (holderKind === 'role') {
      if (!(await consoleRoles(deps, tx)).some((role) => role.id === holder)) throw problem;
      return;
    }
    if (!isId(holder)) throw problem;
    if (holderKind === 'team') {
      const teams = await deps.teams(tx);
      if (!teams.some((team) => team.id === holder && !team.archived)) throw problem;
      return;
    }
    const board = await readBoardRow(tx, holder, 'share');
    if (board === undefined || board.archived_at !== null) throw problem;
  }

  async function listDelegationRules({ tx }: Args<unknown>): Promise<DelegationRuleList> {
    const rows = await selectRules(governanceDb(tx))
      .orderBy((eb) => eb.fn('lower', ['duty']))
      .orderBy((eb) => eb('ceiling_minor', 'is', null))
      .orderBy('ceiling_minor')
      .orderBy('id')
      .execute();
    return { rules: rows.map(await namer(deps, tx, rows)) };
  }

  async function listDelegationHolders({ tx }: Args<unknown>): Promise<DelegationHolders> {
    const boards = await governanceDb(tx)
      .selectFrom('governance.board')
      .select(['id', 'name'])
      .where('archived_at', 'is', null)
      .orderBy((eb) => eb.fn('lower', ['name']))
      .orderBy('id')
      .execute();
    const teams = (await deps.teams(tx)).filter((team) => !team.archived);
    const held = await consoleRoles(deps, tx);
    const approves = await deps.approvesByRole(
      tx,
      held.map((role) => role.id),
    );
    return {
      roles: held.map((role) => ({
        ...role,
        approves: [...(approves.get(role.id) ?? [])],
      })),
      teams: teams.map(({ id, name }) => ({ id, name })),
      boards,
    };
  }

  /** For a replay of the set: the rule as it reads now. */
  const getDelegationRule = async ({ tx, input }: Args<RuleParams>): Promise<DelegationRule> =>
    toRule(tx, await readRule(tx, input.params.ruleId));

  async function createDelegationRule({
    tx,
    context,
    input,
  }: Args<{ body: DelegationRuleInput }>): Promise<DelegationRule> {
    const actor = context.membership.id;
    await checkHolder(tx, input.body);
    const values = written(input.body);
    const base = await baseCurrency(tx);
    const row = await governanceDb(tx)
      .insertInto('governance.delegation_rule')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...values,
        currency: base,
        created_by: actor,
        updated_by: actor,
      }))
      .returning((eb) => [...columns, eb.cast<string | null>('ends_on', 'text').as('ends_on')])
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'governance.delegation_rule.set',
      entityId: row.id,
      changes: changesBetween('governance.delegation_rule', {}, values),
    });
    return toRule(tx, row);
  }

  async function updateDelegationRule({
    tx,
    context,
    input,
  }: Args<RuleParams & { body: DelegationRuleInput }>): Promise<DelegationRule> {
    const { ruleId } = input.params;
    const found = await readRule(tx, ruleId, true);
    const values = written(input.body);
    const changes = changesBetween('governance.delegation_rule', stored(found), values);
    if (Object.keys(changes).length === 0) return toRule(tx, found);
    await checkHolder(tx, input.body);
    const row = await governanceDb(tx)
      .updateTable('governance.delegation_rule')
      .set({ ...values, currency: await baseCurrency(tx), updated_by: context.membership.id })
      .where('id', '=', ruleId)
      .returning((eb) => [...columns, eb.cast<string | null>('ends_on', 'text').as('ends_on')])
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'governance.delegation_rule.changed',
      entityId: ruleId,
      changes,
    });
    return toRule(tx, row);
  }

  async function removeDelegationRule({
    tx,
    context,
    input,
  }: Args<RuleParams>): Promise<undefined> {
    const { ruleId } = input.params;
    const found = await readRule(tx, ruleId, true);
    await governanceDb(tx)
      .deleteFrom('governance.delegation_rule')
      .where('id', '=', ruleId)
      .execute();
    await context.audit.record({
      action: 'governance.delegation_rule.removed',
      entityId: ruleId,
      changes: changesBetween('governance.delegation_rule', stored(found), {
        duty: null,
        action: null,
        ceiling_minor: null,
        approvers: null,
        holder_kind: null,
        holder_role: null,
        holder_team_id: null,
        holder_board_id: null,
        ends_on: null,
      }),
    });
    return undefined;
  }

  const checkDelegation = ({
    tx,
    input,
  }: Args<{ query: DelegationCheckQuery }>): Promise<DelegationAnswer> =>
    delegationFor(deps, tx, input.query.action, input.query.amountMinor);

  return {
    listDelegationRules,
    listDelegationHolders,
    getDelegationRule,
    createDelegationRule,
    updateDelegationRule,
    removeDelegationRule,
    checkDelegation,
  };
}

/** The funder's base currency (#144), which a rule's ceiling is set in. */
async function baseCurrency(tx: Tx): Promise<string> {
  const tenant = await tx
    .$extendTables<{ 'app.tenant': { id: string; base_currency: string } }>()
    .selectFrom('app.tenant')
    .select('base_currency')
    .where('id', '=', (eb) => eb.fn<string>('app.current_tenant_id', []))
    .executeTakeFirst();
  return tenant?.base_currency ?? 'GBP';
}
