// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's work, read once for a request: every project with its
// budget, what was spent and what is promised, its milestones and its
// contracts. Lists, counts, the report and what Fund Accounting is told
// are all worked out from this, so they can never disagree. Costs come
// added up by month, so years of them stay a small read.

import {
  contractState,
  projectFigures,
  ruleFor,
  type BudgetPart,
  type ContractPaymentState,
  type ContractState,
  type DcaSettings,
  type ProjectFigures,
  type ProjectFlow,
  type BuyingRule,
} from '../contracts/index.ts';
import { dcaDb, daysAfter, iso, type DcaDependencies, type Tx } from './context.ts';
import { readSettings } from './settings.ts';

export interface PaymentFacts {
  readonly id: string;
  readonly contractId: string;
  readonly description: string;
  readonly dueOn: string;
  readonly amountMinor: number;
  readonly state: ContractPaymentState;
  readonly paidOn: string | null;
  readonly reference: string | null;
  readonly cameBackOn: string | null;
  /** Recorded as paid by someone here, rather than paid by Payments. */
  readonly byHand: boolean;
  readonly updatedAt: string;
}

export interface ContractFacts {
  readonly id: string;
  readonly projectId: string;
  readonly purchaseId: string | null;
  readonly supplierId: string;
  readonly reference: string;
  readonly title: string;
  readonly categoryKey: string;
  readonly valueMinor: number;
  readonly currency: string;
  readonly startsOn: string;
  readonly endsOn: string | null;
  readonly noticeDays: number | null;
  readonly renews: boolean;
  readonly endedOn: string | null;
  readonly warnings: readonly string[];
  readonly state: ContractState;
  readonly payments: readonly PaymentFacts[];
  /** Agreed and in no payment yet; nothing once the contract has ended. */
  readonly unplannedMinor: number;
}

export interface MilestoneFacts {
  readonly name: string;
  readonly id: string;
  readonly dueOn: string;
  readonly doneOn: string | null;
}

export interface ProjectFacts {
  readonly id: string;
  readonly reference: string;
  readonly name: string;
  readonly kindKey: string;
  readonly stageKey: string;
  readonly activityKey: string | null;
  readonly leadId: string | null;
  readonly startsOn: string | null;
  readonly endsOn: string | null;
  readonly currency: string;
  readonly closedAt: Date | null;
  readonly budget: readonly BudgetPart[];
  readonly flows: readonly ProjectFlow[];
  readonly figures: ProjectFigures;
  readonly milestones: readonly MilestoneFacts[];
  readonly contracts: readonly ContractFacts[];
}

export interface Work {
  readonly settings: DcaSettings;
  readonly today: string;
  readonly projects: ReadonlyMap<string, ProjectFacts>;
}

const grouped = <T, K>(rows: readonly T[], read: (row: T) => K): Map<K, T[]> => {
  const found = new Map<K, T[]>();
  for (const row of rows) {
    const some = found.get(read(row));
    if (some === undefined) found.set(read(row), [row]);
    else some.push(row);
  }
  return found;
};

/** Whether a payment has been made, and the day it counts on. */
const paymentFlow = (payment: PaymentFacts, category: string): ProjectFlow =>
  payment.state === 'paid'
    ? {
        category,
        amountMinor: payment.amountMinor,
        state: 'spent',
        on: payment.paidOn ?? payment.dueOn,
      }
    : { category, amountMinor: payment.amountMinor, state: 'promised', on: payment.dueOn };

/** Every contract, or one project's, with each payment as Payments or a person has it. */
export async function readContracts(
  deps: DcaDependencies,
  tx: Tx,
  settings: DcaSettings,
  today: string,
  only: {
    readonly projectId?: string | undefined;
    readonly contractId?: string | undefined;
    readonly supplierId?: string | undefined;
  } = {},
): Promise<ContractFacts[]> {
  const db = dcaDb(tx);
  let contracts = db.selectFrom('dca.contract as c');
  let payments = db.selectFrom('dca.contract_payment as p');
  const { projectId, contractId, supplierId } = only;
  if (projectId !== undefined) {
    contracts = contracts.where('c.project_id', '=', projectId);
    payments = payments.where('p.contract_id', 'in', (eb) =>
      eb.selectFrom('dca.contract').select('id').where('project_id', '=', projectId),
    );
  }
  if (supplierId !== undefined) {
    contracts = contracts.where('c.supplier_party_id', '=', supplierId);
    payments = payments.where('p.contract_id', 'in', (eb) =>
      eb.selectFrom('dca.contract').select('id').where('supplier_party_id', '=', supplierId),
    );
  }
  if (contractId !== undefined) {
    contracts = contracts.where('c.id', '=', contractId);
    payments = payments.where('p.contract_id', '=', contractId);
  }
  const rows = await contracts
    .select((eb) => [
      'c.id',
      'c.project_id',
      'c.purchase_id',
      'c.supplier_party_id',
      'c.reference',
      'c.title',
      'c.category_key',
      'c.value_minor',
      'c.currency',
      eb.cast<string>('c.starts_on', 'text').as('starts_on'),
      eb.cast<string | null>('c.ends_on', 'text').as('ends_on'),
      'c.notice_days',
      'c.renews',
      eb.cast<string | null>('c.ended_on', 'text').as('ended_on'),
      'c.warnings',
    ])
    .execute();
  const paid = await payments
    .select((eb) => [
      'p.id',
      'p.contract_id',
      'p.description',
      eb.cast<string>('p.due_on', 'text').as('due_on'),
      'p.amount_minor',
      'p.status',
      eb.cast<string | null>('p.paid_on', 'text').as('paid_on'),
      'p.reference',
      'p.updated_at',
    ])
    .orderBy('p.due_on')
    .orderBy('p.id')
    .execute();
  const standing = await deps.payments.states(
    tx,
    paid.filter((row) => row.status === 'asked').map((row) => row.id),
  );
  const facts = paid.map((row): PaymentFacts => {
    // One that Payments no longer has, because someone cancelled it there, is planned again.
    const asked = row.status === 'asked' ? standing.get(row.id) : undefined;
    return {
      id: row.id,
      contractId: row.contract_id,
      description: row.description,
      dueOn: row.due_on,
      amountMinor: Number(row.amount_minor),
      state: row.status === 'paid' ? 'paid' : (asked?.status ?? 'planned'),
      paidOn: row.paid_on ?? asked?.paidOn ?? null,
      reference: row.reference,
      cameBackOn: asked?.cameBackOn ?? null,
      byHand: row.status === 'paid',
      updatedAt: iso(row.updated_at),
    };
  });
  const byContract = grouped(facts, (payment) => payment.contractId);
  return rows.map((row): ContractFacts => {
    const own = byContract.get(row.id) ?? [];
    const dates = {
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      noticeDays: row.notice_days,
      renews: row.renews,
      endedOn: row.ended_on,
    };
    const valueMinor = Number(row.value_minor);
    return {
      id: row.id,
      projectId: row.project_id,
      purchaseId: row.purchase_id,
      supplierId: row.supplier_party_id,
      reference: row.reference,
      title: row.title,
      categoryKey: row.category_key,
      valueMinor,
      currency: row.currency,
      ...dates,
      warnings: row.warnings,
      state: contractState(dates, today, settings.warnDays),
      payments: own,
      unplannedMinor:
        row.ended_on === null
          ? valueMinor - own.reduce((sum, payment) => sum + payment.amountMinor, 0)
          : 0,
    };
  });
}

/**
 * A contract's payments that are made or still to be made. One only planned
 * stops being owed when its contract ends.
 */
export const paymentsOwing = ({ endedOn, payments }: ContractFacts): readonly PaymentFacts[] =>
  endedOn === null ? payments : payments.filter(({ state }) => state !== 'planned');

/** What a contract has cost and has still to cost its project. */
export const contractFlows = (contract: ContractFacts): ProjectFlow[] => [
  ...paymentsOwing(contract).map((payment) => paymentFlow(payment, contract.categoryKey)),
  ...(contract.unplannedMinor > 0
    ? [
        {
          category: contract.categoryKey,
          amountMinor: contract.unplannedMinor,
          state: 'promised' as const,
          on: null,
        },
      ]
    : []),
];

/** All the organisation's projects, or one of them. */
export async function readWork(deps: DcaDependencies, tx: Tx, projectId?: string): Promise<Work> {
  const db = dcaDb(tx);
  const [settings, today] = [await readSettings(tx), await deps.today(tx)];
  let projects = db.selectFrom('dca.project');
  let budgets = db.selectFrom('dca.budget_line');
  let costs = db.selectFrom('dca.cost').where('status', '=', 'recorded');
  let milestones = db.selectFrom('dca.milestone');
  if (projectId !== undefined) {
    projects = projects.where('id', '=', projectId);
    budgets = budgets.where('project_id', '=', projectId);
    costs = costs.where('project_id', '=', projectId);
    milestones = milestones.where('project_id', '=', projectId);
  }
  const rows = await projects
    .select((eb) => [
      'id',
      'reference',
      'name',
      'kind_key',
      'stage_key',
      'activity_key',
      'lead_id',
      eb.cast<string | null>('starts_on', 'text').as('starts_on'),
      eb.cast<string | null>('ends_on', 'text').as('ends_on'),
      'currency',
      'closed_at',
    ])
    .orderBy((eb) => eb.fn('lower', ['name']))
    .orderBy('id')
    .execute();
  const lines = grouped(
    await budgets
      .select((eb) => [
        'project_id',
        'category_key',
        eb.fn.sum<string>('amount_minor').as('amount_minor'),
      ])
      .groupBy(['project_id', 'category_key'])
      .execute(),
    (row) => row.project_id,
  );
  // The first of the month stands for the month, which every figure here is worked out by.
  const spent = grouped(
    await costs
      .select((eb) => [
        'project_id',
        'category_key',
        eb.fn<string>('to_char', ['spent_on', eb.val('YYYY-MM-01')]).as('on'),
        eb.fn.sum<string>('amount_minor').as('amount_minor'),
      ])
      .groupBy(['project_id', 'category_key', 'on'])
      .execute(),
    (row) => row.project_id,
  );
  const points = grouped(
    await milestones
      .select((eb) => [
        'id',
        'project_id',
        'name',
        eb.cast<string>('due_on', 'text').as('due_on'),
        eb.cast<string | null>('done_on', 'text').as('done_on'),
      ])
      .orderBy('due_on')
      .orderBy('id')
      .execute(),
    (row) => row.project_id,
  );
  const contracts = grouped(
    await readContracts(deps, tx, settings, today, { projectId }),
    (contract) => contract.projectId,
  );
  return {
    settings,
    today,
    projects: new Map(
      rows.map((row): [string, ProjectFacts] => {
        const budget = (lines.get(row.id) ?? []).map((line) => ({
          category: line.category_key,
          amountMinor: Number(line.amount_minor),
        }));
        const own = contracts.get(row.id) ?? [];
        const flows: ProjectFlow[] = [
          ...(spent.get(row.id) ?? []).map((cost) => ({
            category: cost.category_key,
            amountMinor: Number(cost.amount_minor),
            state: 'spent' as const,
            on: cost.on,
          })),
          ...own.flatMap(contractFlows),
        ];
        return [
          row.id,
          {
            id: row.id,
            reference: row.reference,
            name: row.name,
            kindKey: row.kind_key,
            stageKey: row.stage_key,
            activityKey: row.activity_key,
            leadId: row.lead_id,
            startsOn: row.starts_on,
            endsOn: row.ends_on,
            currency: row.currency,
            closedAt: row.closed_at,
            budget,
            flows,
            figures: projectFigures(budget, flows),
            milestones: (points.get(row.id) ?? []).map((point) => ({
              id: point.id,
              name: point.name,
              dueOn: point.due_on,
              doneOn: point.done_on,
            })),
            contracts: own,
          },
        ];
      }),
    ),
  };
}

/** The buying rule for an amount. With no exchange rate it is judged as it stands. */
export async function ruleOf(
  deps: DcaDependencies,
  tx: Tx,
  settings: DcaSettings,
  amountMinor: number,
  currency: string,
): Promise<BuyingRule> {
  return ruleFor(
    settings.buyingRules,
    (await deps.inBase(tx, amountMinor, currency)) ?? amountMinor,
  );
}

/** How far back what a supplier has had is added up. */
const SUPPLIER_DAYS = 365;

/**
 * The buying rule for an amount with what else its supplier has had: every
 * other contract that started in the last 12 months with no approval
 * recorded, so one purchase split in two meets the limit it was split to
 * miss (#1109). What someone approved has been looked at, and is left out.
 */
export async function ruleInTotal(
  deps: DcaDependencies,
  tx: Tx,
  { settings, today }: Pick<Work, 'settings' | 'today'>,
  asked: {
    readonly supplierId: string;
    readonly amountMinor: number;
    readonly currency: string;
    readonly contractId: string | null;
  },
): Promise<BuyingRule> {
  const since = daysAfter(today, -SUPPLIER_DAYS);
  const others = (
    await readContracts(deps, tx, settings, today, { supplierId: asked.supplierId })
  ).filter((contract) => contract.id !== asked.contractId && contract.startsOn >= since);
  const bought = others.flatMap(({ purchaseId }) => (purchaseId === null ? [] : [purchaseId]));
  const approved = new Set(
    bought.length === 0
      ? []
      : (
          await dcaDb(tx)
            .selectFrom('dca.purchase_approval')
            .select('purchase_id')
            .where('purchase_id', 'in', bought)
            .where('status', '=', 'applied')
            .execute()
        ).map((row) => row.purchase_id),
  );
  let total = 0;
  for (const { amountMinor, currency } of [
    asked,
    ...others
      .filter(({ purchaseId }) => purchaseId === null || !approved.has(purchaseId))
      .map((contract) => ({
        amountMinor: contractFlows(contract).reduce((sum, flow) => sum + flow.amountMinor, 0),
        currency: contract.currency,
      })),
  ]) {
    total += (await deps.inBase(tx, amountMinor, currency)) ?? amountMinor;
  }
  return ruleFor(settings.buyingRules, total);
}
