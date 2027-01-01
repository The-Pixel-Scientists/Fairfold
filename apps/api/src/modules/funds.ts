// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's composition (ADR 0016, ADR 0072): its routes and audit
// rules, built from the platform's dependencies. Every handler runs in the
// request's transaction, so row-level security keeps each answer in the
// caller's organisation, and the platform has checked the module switch,
// the permission and the step-up window before it runs.
//
// Fund Accounting reads no other tool's tables. What draws on its funds
// comes through each tool that is switched on: grants tells it the awards
// that have been released, with their payments, and Activities its projects
// with their costs. A donor's name comes through the party module's own
// server.

import { funderToday } from '@pixel-scientists/db';
import { projectUses } from '@pixel-scientists/dca/server';
import { fundsRoutes } from '@pixel-scientists/funds/contracts';
import {
  allocationChange,
  budgetChange,
  fundsErasure,
  fundsHandlers,
  fundsRepoint,
  fundsSubjectData,
  fundsSubjectRules,
  fundsWarehouse,
  fundTasks,
  type FundsDependencies,
  type SourceUse,
} from '@pixel-scientists/funds/server';
import { fundIncome } from '@pixel-scientists/fundraising/server';
import {
  awardFunding,
  programmeTitles,
  submissionProgramme,
} from '@pixel-scientists/grants/server';

import { recordHistory } from '../platform/audit-log/index.ts';
import { memberNames } from '../platform/members/names.ts';
import { recordTaskRouteList } from '../platform/tasks/index.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import { dcaDependencies } from './dca-parts.ts';
import { grantsPayments } from './grants-payments.ts';
import { partOf, settingsChange } from './last-changes.ts';
import { partyLabels } from './party-labels.ts';
import { switchedOn } from './switched-on.ts';
import type { ModuleFactory } from './types.ts';

const AWARD = { module: 'grants', kind: 'award', paymentKind: 'award_payment' } as const;
const PROJECT = { module: 'dca', kind: 'project', paymentKind: 'project_cost' } as const;

const awards: FundsDependencies['uses'] = async (tx, id) => {
  if (!(await switchedOn(tx, 'grants'))) return [];
  const found = await awardFunding(tx, grantsPayments, { id });
  return found.map((award): SourceUse => ({
    ...award,
    source: AWARD,
    use: 'grants',
    path: `/grants/${award.id}`,
  }));
};

const projects =
  (platform: Parameters<typeof dcaDependencies>[0]): FundsDependencies['uses'] =>
  async (tx, id) => {
    if (!(await switchedOn(tx, 'dca'))) return [];
    const found = await projectUses(dcaDependencies(platform), tx, id);
    return found.map((project): SourceUse => ({
      ...project,
      source: PROJECT,
      use: 'activities',
      individual: false,
      awardedOn: null,
      programme: null,
      path: `/activities/projects/${project.id}`,
    }));
  };

const fundHistory = recordHistory('funds.fund', 'fundId');

export const fundsComposition: ModuleFactory = ({ platform }) => {
  const ofProjects = projects(platform);
  const handlers = fundsHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    partyNames: partyLabels,
    programmes: async (tx) => ((await switchedOn(tx, 'grants')) ? programmeTitles(tx) : []),
    uses: async (tx, id) => [...(await awards(tx, id)), ...(await ofProjects(tx, id))],
    // What a donor said can be recorded before an application is decided, so it is not yet in uses().
    source: async (tx, id) => {
      if ((await switchedOn(tx, 'grants')) && (await submissionProgramme(tx, id)) !== null) {
        return AWARD;
      }
      return (await ofProjects(tx, id)).length > 0 ? PROJECT : null;
    },
    income: async (tx) => ((await switchedOn(tx, 'fundraising')) ? fundIncome(tx) : []),
    memberNames,
    today: funderToday,
  });

  return {
    routes: [
      route(fundsRoutes.getFundsOverview, handlers.getFundsOverview),
      route(fundsRoutes.getFundSettings, handlers.getFundSettings),
      route(
        fundsRoutes.setFundSettings,
        handlers.setFundSettings,
        settingsChange('funds.settings'),
      ),
      route(fundsRoutes.listPeriods, handlers.listPeriods),
      route(fundsRoutes.createPeriod, handlers.createPeriod, {
        replay: ({ tx, context, id }) =>
          handlers.getPeriod({
            tx,
            context,
            input: { params: { periodId: platform.created(id) } },
          }),
      }),
      route(fundsRoutes.updatePeriod, handlers.updatePeriod, changeOf('funds.period', 'periodId')),
      route(fundsRoutes.closePeriod, handlers.closePeriod),
      route(fundsRoutes.reopenPeriod, handlers.reopenPeriod),
      route(fundsRoutes.getPeriodBudgets, handlers.getPeriodBudgets),
      route(fundsRoutes.listFunds, handlers.listFunds),
      route(fundsRoutes.getFundChoices, handlers.getFundChoices),
      route(fundsRoutes.createFund, handlers.createFund, {
        replay: ({ tx, context, id }) =>
          handlers.getFund({ tx, context, input: { params: { fundId: platform.created(id) } } }),
      }),
      route(fundsRoutes.getFund, handlers.getFund),
      route(fundsRoutes.updateFund, handlers.updateFund, changeOf('funds.fund', 'fundId')),
      route(fundsRoutes.closeFund, handlers.closeFund),
      route(fundsRoutes.reopenFund, handlers.reopenFund),
      route(fundsRoutes.getFundHistory, async (args) => {
        const page = await fundHistory(args);
        return { ...page, events: await handlers.namedHistory(args.tx, page.events) };
      }),
      route(fundsRoutes.getFundMonths, handlers.getFundMonths),
      route(fundsRoutes.getFundBudgets, handlers.getFundBudgets),
      route(fundsRoutes.setFundBudget, handlers.setFundBudget, budgetChange),
      route(fundsRoutes.listAccountsFigures, handlers.listAccountsFigures),
      route(fundsRoutes.addAccountsFigure, handlers.addAccountsFigure),
      route(fundsRoutes.removeAccountsFigure, handlers.removeAccountsFigure),
      route(fundsRoutes.listFundEntries, handlers.listFundEntries),
      route(fundsRoutes.addFundEntry, handlers.addFundEntry),
      route(fundsRoutes.removeFundEntry, handlers.removeFundEntry),
      route(fundsRoutes.getFundStatement, handlers.getFundStatement),
      route(fundsRoutes.listFundCharges, handlers.listFundCharges),
      route(fundsRoutes.startFundCharge, handlers.startFundCharge),
      route(
        fundsRoutes.endFundCharge,
        handlers.endFundCharge,
        partOf(['funds.fund', 'fundId'], ['funds.fund_charge', 'fundChargeId']),
      ),
      route(fundsRoutes.listChargeRules, handlers.listChargeRules),
      route(fundsRoutes.createChargeRule, handlers.createChargeRule),
      route(
        fundsRoutes.changeChargeRule,
        handlers.changeChargeRule,
        changeOf('funds.charge_rule', 'ruleId'),
      ),
      route(fundsRoutes.listDueCharges, handlers.listDueCharges),
      route(fundsRoutes.takeDueCharges, handlers.takeDueCharges),
      route(fundsRoutes.listDonorViews, handlers.listDonorViews),
      route(fundsRoutes.addDonorView, handlers.addDonorView),
      route(fundsRoutes.removeDonorView, handlers.removeDonorView),
      route(fundsRoutes.listFundUses, handlers.listFundUses),
      route(fundsRoutes.listAwardFunds, handlers.listAwardFunds),
      route(fundsRoutes.getAwardFunds, handlers.getAwardFunds),
      route(fundsRoutes.checkAwardFunds, handlers.checkAwardFunds),
      route(fundsRoutes.setAwardFunds, handlers.setAwardFunds, allocationChange('awardId')),
      route(fundsRoutes.setPaymentFunds, handlers.setPaymentFunds, allocationChange('paymentId')),
      route(fundsRoutes.listMoves, handlers.listMoves),
      route(fundsRoutes.getMove, handlers.getMove),
      route(fundsRoutes.requestMove, handlers.requestMove, {
        replay: ({ tx, context, id }) =>
          handlers.getMove({ tx, context, input: { params: { moveId: platform.created(id) } } }),
      }),
      route(fundsRoutes.approveMove, handlers.approveMove),
      route(fundsRoutes.rejectMove, handlers.rejectMove),
      route(fundsRoutes.withdrawMove, handlers.withdrawMove),
      ...recordTaskRouteList(
        { list: fundsRoutes.listFundTasks, add: fundsRoutes.addFundTask },
        'fundId',
        fundTasks,
      ),
    ],
    subjectRules: fundsSubjectRules,
    taskOwners: [fundTasks],
    repoints: [fundsRepoint],
    erasure: [fundsErasure],
    warehouse: [fundsWarehouse],
    subjectData: [fundsSubjectData],
  };
};
