// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Activities' composition (ADR 0016, ADR 0074): its routes and audit
// rules, built from the platform's dependencies. Every handler runs in the
// request's transaction, so row-level security keeps each answer in the
// caller's organisation, and the platform has checked the module switch,
// the permission and the step-up window before it runs.

import { dcaRoutes } from '@pixel-scientists/dca/contracts';
import {
  dcaErasure,
  dcaHandlers,
  dcaRepoint,
  dcaSubjectData,
  dcaSubjectRules,
  dcaWarehouse,
  projectTasks,
} from '@pixel-scientists/dca/server';

import { recordHistory } from '../platform/audit-log/index.ts';
import { recordTaskRouteList } from '../platform/tasks/index.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import { dcaDependencies } from './dca-parts.ts';
import { partOf, projectBudgetChange, settingsChange } from './last-changes.ts';
import type { ModuleFactory } from './types.ts';

export const dcaComposition: ModuleFactory = ({ platform }) => {
  const handlers = dcaHandlers(dcaDependencies(platform));

  // A change asked for twice answers with the record as it stands.
  const projectReplay = {
    replay: ({
      tx,
      context,
      input,
    }: Omit<Parameters<typeof handlers.getProject>[0], 'input'> & {
      input: { params: { projectId: string } };
    }) =>
      handlers.getProject({
        tx,
        context,
        input: { params: { projectId: input.params.projectId } },
      }),
  };
  const purchaseReplay = {
    replay: ({
      tx,
      context,
      input,
    }: Omit<Parameters<typeof handlers.getPurchase>[0], 'input'> & {
      input: { params: { purchaseId: string } };
    }) =>
      handlers.getPurchase({
        tx,
        context,
        input: { params: { purchaseId: input.params.purchaseId } },
      }),
  };
  const contractReplay = {
    replay: ({
      tx,
      context,
      input,
    }: Omit<Parameters<typeof handlers.getContract>[0], 'input'> & {
      input: { params: { supplierContractId: string } };
    }) =>
      handlers.getContract({
        tx,
        context,
        input: { params: { supplierContractId: input.params.supplierContractId } },
      }),
  };

  return {
    routes: [
      route(dcaRoutes.getDcaOverview, handlers.getDcaOverview),
      route(dcaRoutes.getDcaSettings, handlers.getDcaSettings),
      route(dcaRoutes.setDcaSettings, handlers.setDcaSettings, settingsChange('dca.settings')),
      route(dcaRoutes.getDcaChoices, handlers.getDcaChoices),
      route(dcaRoutes.listProjects, handlers.listProjects),
      route(dcaRoutes.listProjectChoices, handlers.listProjectChoices),
      route(dcaRoutes.createProject, handlers.createProject, {
        replay: ({ tx, context, id }) =>
          handlers.getProject({
            tx,
            context,
            input: { params: { projectId: platform.created(id) } },
          }),
      }),
      route(dcaRoutes.getProject, handlers.getProject),
      route(dcaRoutes.updateProject, handlers.updateProject, changeOf('dca.project', 'projectId')),
      route(dcaRoutes.closeProject, handlers.closeProject),
      route(dcaRoutes.reopenProject, handlers.reopenProject),
      route(dcaRoutes.getProjectHistory, recordHistory('dca.project', 'projectId')),
      route(dcaRoutes.setProjectBudget, handlers.setProjectBudget, projectBudgetChange),
      route(dcaRoutes.addMilestone, handlers.addMilestone, projectReplay),
      route(
        dcaRoutes.updateMilestone,
        handlers.updateMilestone,
        partOf(['dca.project', 'projectId'], ['dca.milestone', 'milestoneId']),
      ),
      route(dcaRoutes.removeMilestone, handlers.removeMilestone),
      route(dcaRoutes.addTeamMember, handlers.addTeamMember, projectReplay),
      route(dcaRoutes.removeTeamMember, handlers.removeTeamMember),
      route(dcaRoutes.addPartner, handlers.addPartner, projectReplay),
      route(dcaRoutes.removePartner, handlers.removePartner),
      route(dcaRoutes.listCosts, handlers.listCosts),
      route(dcaRoutes.recordCost, handlers.recordCost, projectReplay),
      route(dcaRoutes.voidCost, handlers.voidCost),
      route(dcaRoutes.uploadActivityFile, handlers.uploadActivityFile, {
        replay: async ({ tx, id }) =>
          (await handlers.replayActivityFile(tx, platform.created(id))) ?? platform.missing(),
      }),
      route(dcaRoutes.addProjectDocument, handlers.addProjectDocument, {
        replay: ({ tx, input }) => handlers.readAfterAdding({ tx, input }),
      }),
      route(dcaRoutes.downloadProjectDocument, handlers.downloadProjectDocument),
      route(dcaRoutes.removeProjectDocument, handlers.removeProjectDocument),
      route(dcaRoutes.listPurchases, handlers.listPurchases),
      route(dcaRoutes.createPurchase, handlers.createPurchase, {
        replay: ({ tx, context, id }) =>
          handlers.getPurchase({
            tx,
            context,
            input: { params: { purchaseId: platform.created(id) } },
          }),
      }),
      route(dcaRoutes.getPurchase, handlers.getPurchase),
      route(
        dcaRoutes.updatePurchase,
        handlers.updatePurchase,
        changeOf('dca.purchase', 'purchaseId'),
      ),
      route(dcaRoutes.cancelPurchase, handlers.cancelPurchase),
      route(dcaRoutes.getPurchaseHistory, recordHistory('dca.purchase', 'purchaseId')),
      route(dcaRoutes.addQuote, handlers.addQuote, purchaseReplay),
      route(dcaRoutes.removeQuote, handlers.removeQuote),
      route(dcaRoutes.requestPurchase, handlers.requestPurchase, purchaseReplay),
      route(dcaRoutes.approvePurchase, handlers.approvePurchase),
      route(dcaRoutes.rejectPurchase, handlers.rejectPurchase),
      route(dcaRoutes.withdrawPurchase, handlers.withdrawPurchase),
      route(dcaRoutes.listContracts, handlers.listContracts),
      route(dcaRoutes.createContract, handlers.createContract, {
        replay: ({ tx, context, id }) =>
          handlers.getContract({
            tx,
            context,
            input: { params: { supplierContractId: platform.created(id) } },
          }),
      }),
      route(dcaRoutes.getContract, handlers.getContract),
      route(
        dcaRoutes.updateContract,
        handlers.updateContract,
        changeOf('dca.contract', 'supplierContractId'),
      ),
      route(dcaRoutes.endContract, handlers.endContract),
      route(dcaRoutes.getContractHistory, recordHistory('dca.contract', 'supplierContractId')),
      route(dcaRoutes.addContractPayment, handlers.addContractPayment, contractReplay),
      route(
        dcaRoutes.updateContractPayment,
        handlers.updateContractPayment,
        partOf(
          ['dca.contract', 'supplierContractId'],
          ['dca.contract_payment', 'contractPaymentId'],
        ),
      ),
      route(dcaRoutes.removeContractPayment, handlers.removeContractPayment),
      route(dcaRoutes.askContractPayment, handlers.askContractPayment),
      route(dcaRoutes.recallContractPayment, handlers.recallContractPayment),
      route(dcaRoutes.recordContractPayment, handlers.recordContractPayment),
      route(dcaRoutes.listSupport, handlers.listSupport),
      route(dcaRoutes.recordSupport, handlers.recordSupport, {
        replay: ({ tx, id }) => handlers.readSupport(tx, platform.created(id)),
      }),
      route(dcaRoutes.updateSupport, handlers.updateSupport, changeOf('dca.support', 'supportId')),
      route(dcaRoutes.removeSupport, handlers.removeSupport),
      route(dcaRoutes.listGranteeGrants, handlers.listGranteeGrants),
      route(dcaRoutes.getActivityReport, handlers.getActivityReport),
      route(dcaRoutes.addSharedCost, handlers.addSharedCost, {
        replay: ({ tx, context, input }) =>
          handlers.getActivityReport({ tx, context, input: { query: { year: input.body.year } } }),
      }),
      route(
        dcaRoutes.updateSharedCost,
        handlers.updateSharedCost,
        changeOf('dca.shared_cost', 'sharedCostId'),
      ),
      route(dcaRoutes.removeSharedCost, handlers.removeSharedCost),
      ...recordTaskRouteList(
        { list: dcaRoutes.listProjectTasks, add: dcaRoutes.addProjectTask },
        'projectId',
        projectTasks,
      ),
    ],
    subjectRules: dcaSubjectRules,
    taskOwners: [projectTasks],
    repoints: [dcaRepoint],
    warehouse: [dcaWarehouse],
    erasure: [dcaErasure],
    subjectData: [dcaSubjectData],
  };
};
