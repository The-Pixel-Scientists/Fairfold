// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fund Accounting is told about the projects here (ADR 0072): what
// each one takes in all, and every cost and payment of it with its own id,
// so that one of them can be given a fund of its own. A project takes its
// budget, or what it has spent and promised once that is more.

import { dcaDb, type DcaDependencies, type Tx } from './context.ts';
import { paymentsOwing, readWork, type ProjectFacts } from './work.ts';

export interface ProjectUse {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
  readonly closed: boolean;
  readonly amountMinor: number;
  /** Planned or agreed, with no day to it yet. */
  readonly undatedMinor: number;
  readonly flows: readonly {
    readonly id: string;
    readonly on: string;
    readonly amountMinor: number;
    readonly state: 'spent' | 'promised';
  }[];
}

const paymentsOf = (project: ProjectFacts) =>
  project.contracts.flatMap((contract) =>
    paymentsOwing(contract).map((payment) => ({
      id: payment.id,
      on: payment.state === 'paid' ? (payment.paidOn ?? payment.dueOn) : payment.dueOn,
      amountMinor: payment.amountMinor,
      state: payment.state === 'paid' ? ('spent' as const) : ('promised' as const),
    })),
  );

/** Every project with any money to it, or one of them. */
export async function projectUses(
  deps: DcaDependencies,
  tx: Tx,
  projectId?: string,
): Promise<ProjectUse[]> {
  const { projects } = await readWork(deps, tx, projectId);
  let costs = dcaDb(tx).selectFrom('dca.cost').where('status', '=', 'recorded');
  if (projectId !== undefined) costs = costs.where('project_id', '=', projectId);
  const spent = Map.groupBy(
    await costs
      .select((eb) => [
        'id',
        'project_id',
        eb.cast<string>('spent_on', 'text').as('spent_on'),
        'amount_minor',
      ])
      .orderBy('spent_on')
      .orderBy('id')
      .execute(),
    (row) => row.project_id,
  );
  return [...projects.values()].flatMap((project): ProjectUse[] => {
    const flows = [
      ...(spent.get(project.id) ?? []).map((cost) => ({
        id: cost.id,
        on: cost.spent_on,
        amountMinor: Number(cost.amount_minor),
        state: 'spent' as const,
      })),
      ...paymentsOf(project),
    ];
    const { budgetMinor, spentMinor, promisedMinor } = project.figures;
    const used = spentMinor + promisedMinor;
    // Once it is closed, what was planned and never spent goes back to the fund.
    const amountMinor = project.closedAt === null ? Math.max(budgetMinor ?? 0, used) : used;
    if (amountMinor === 0) return [];
    const dated = flows.reduce((sum, flow) => sum + flow.amountMinor, 0);
    return [
      {
        id: project.id,
        name: project.name,
        currency: project.currency,
        closed: project.closedAt !== null,
        amountMinor,
        undatedMinor: amountMinor - dated,
        flows,
      },
    ];
  });
}
