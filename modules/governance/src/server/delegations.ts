// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The delegation routes' handlers, and `delegationFor`, which another
// tool's server calls through the API to ask who may approve an amount
// (ADR 0016). A rule is held by a role, a team or a board, never by a named
// person. With no rule for an approval, the answer is the default.

import { idSchema } from '@pixel-scientists/domain';
import { currencyOf, roles } from '@pixel-scientists/domain/platform';

import {
  DEFAULT_APPROVERS,
  covers,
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

const selectRules = (db: GovernanceDb) =>
  db.selectFrom('governance.delegation_rule').select(columns);

type RuleRow = Awaited<ReturnType<ReturnType<typeof selectRules>['executeTakeFirstOrThrow']>>;

/** The roles a console member can hold, by code. */
const consoleRoles = Object.entries(roles)
  .filter(([, role]) => role.app === 'console')
  .map(([id, role]) => ({ id, name: role.label }));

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
});

/** Reads the names of who holds the rules, as they are now. */
async function namer(
  deps: Pick<GovernanceDependencies, 'teams'>,
  tx: Tx,
  rows: readonly RuleRow[],
) {
  const teams = rows.some((row) => row.holder_kind === 'team') ? await deps.teams(tx) : [];
  const boardIds = rows.flatMap((row) => row.holder_board_id ?? []);
  const boards =
    boardIds.length === 0
      ? []
      : await governanceDb(tx)
          .selectFrom('governance.board')
          .select(['id', 'name'])
          .where('id', 'in', boardIds)
          .execute();
  const names = new Map(
    [...consoleRoles, ...teams, ...boards].map(({ id, name }) => [id, name] as const),
  );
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
      holderName: names.get(holder) ?? holder,
      note: row.note,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  };
}

/**
 * Who may approve `action` for `amountMinor` in the transaction's tenant:
 * the rules whose ceiling covers the amount, or the default where the
 * organisation has set no rule for the action. For another tool's server,
 * which the API hands this to.
 */
export async function delegationFor(
  deps: Pick<GovernanceDependencies, 'teams'>,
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
    rules: rows.map(name).filter((rule) => covers(rule, amountMinor)),
  };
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
      if (!consoleRoles.some((role) => role.id === holder)) throw problem;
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
    return {
      roles: consoleRoles,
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
      .returning(columns)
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
      .returning(columns)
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
