// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Activities landing page, worked out from the same rows as the lists
// it links to, so a count and the list behind it always agree.

import { currencyOf } from '@pixel-scientists/domain/platform';

import { projectMonths, type Coming, type DcaOverview } from '../contracts/index.ts';
import { paymentLate, unapproved } from './agreements.ts';
import { purchaseCounts } from './buying.ts';
import { dcaDb, daysAfter, type Args, type DcaDependencies } from './context.ts';
import { isLate, isOver, lateMilestones, totalsOf } from './projects.ts';
import { readWork, type ProjectFacts } from './work.ts';

const COMING_LIMIT = 12;
/** Months shown on each side of the present one. */
const MONTHS_EACH_WAY = 6;

function monthFrom(today: string, step: number): string {
  const [year = 0, month = 1] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + step, 1)).toISOString().slice(0, 7);
}

/** What has a day to it on one project: late, or before `until`. */
function comingOn(project: ProjectFacts, today: string, until: string): Coming[] {
  const contracts = project.contracts.filter((contract) => contract.endedOn === null);
  return [
    ...project.milestones
      .filter((milestone) => milestone.doneOn === null && milestone.dueOn <= until)
      .map((milestone) => ({
        kind: 'milestone' as const,
        id: milestone.id,
        recordId: project.id,
        title: milestone.name,
        about: project.name,
        on: milestone.dueOn,
        late: isLate(milestone, today),
        amountMinor: null,
        currency: null,
      })),
    ...contracts.flatMap((contract) =>
      contract.payments
        .filter((payment) => payment.state !== 'paid' && payment.dueOn <= until)
        .map((payment) => ({
          kind: 'payment' as const,
          id: payment.id,
          recordId: contract.id,
          title: payment.description === '' ? contract.title : payment.description,
          about: payment.description === '' ? project.name : contract.title,
          on: payment.dueOn,
          late: payment.dueOn < today,
          amountMinor: payment.amountMinor,
          currency: currencyOf(contract.currency),
        })),
    ),
    ...contracts.flatMap((contract) =>
      contract.endsOn !== null && contract.endsOn <= until && contract.state !== 'running'
        ? [
            {
              kind: 'contract' as const,
              id: contract.id,
              recordId: contract.id,
              title: contract.title,
              about: project.name,
              on: contract.endsOn,
              late: contract.endsOn < today,
              amountMinor: null,
              currency: null,
            },
          ]
        : [],
    ),
  ];
}

export function overviewHandlers(deps: DcaDependencies) {
  async function getDcaOverview({ tx }: Args<unknown>): Promise<DcaOverview> {
    const work = await readWork(deps, tx);
    const { settings, today } = work;
    const { base_currency: base } = await dcaDb(tx)
      .selectFrom('app.tenant')
      .select('base_currency')
      .executeTakeFirstOrThrow();
    const open = [...work.projects.values()].filter((project) => project.closedAt === null);
    const contracts = open
      .flatMap((project) => project.contracts)
      .filter((contract) => contract.endedOn === null);
    const [first, last] = [monthFrom(today, -MONTHS_EACH_WAY), monthFrom(today, MONTHS_EACH_WAY)];
    const until = daysAfter(today, settings.warnDays);
    return {
      openProjects: open.length,
      totals: totalsOf(open),
      currency: currencyOf(base),
      months: projectMonths(
        open
          .filter((project) => project.currency === base)
          .flatMap((project) => project.flows)
          .filter(({ on }) => on !== null && on.slice(0, 7) >= first && on.slice(0, 7) <= last),
      ),
      todo: {
        projectsLate: open.filter((project) => lateMilestones(project, today) > 0).length,
        projectsOver: open.filter(isOver).length,
        projectsUnbudgeted: open.filter((project) => project.budget.length === 0).length,
        projectsUnreported: open.filter((project) => project.activityKey === null).length,
        ...(await purchaseCounts(deps, tx, settings)),
        contractsEnding: contracts.filter((contract) => contract.state === 'ending').length,
        contractsOver: contracts.filter((contract) => contract.state === 'over').length,
        contractsLate: contracts.filter((contract) => paymentLate(contract, today)).length,
        contractsUnapproved: contracts.filter(unapproved).length,
      },
      coming: open
        .flatMap((project) => comingOn(project, today, until))
        .toSorted((a, b) => a.on.localeCompare(b.on) || a.title.localeCompare(b.title))
        .slice(0, COMING_LIMIT),
      warnDays: settings.warnDays,
    };
  }

  return { getDcaOverview };
}
