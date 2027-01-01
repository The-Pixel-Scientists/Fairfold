// SPDX-License-Identifier: AGPL-3.0-or-later
//
// dca's routes (ADR 0004): console only, over the whole tenant, each under
// one of the Activities permissions. The acting member always comes from
// the session.
//
// - Members who view Activities read every list, page and figure.
// - Members who run projects make, change and close them, keep their plans,
//   people, costs and documents, record help given to grantees, and keep
//   the costs the report shares out.
// - Members who buy record what is needed, quotes and contracts, and put a
//   supplier forward. Members who approve purchases approve or reject one
//   someone else put forward, after signing in again.
// - Members who set Activities up change its words and buying rules.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes, fileViewSchema, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  contractChangeSchema,
  contractInputSchema,
  contractListSchema,
  contractPaidSchema,
  contractPaymentInputSchema,
  contractQuerySchema,
  contractSchema,
  endContractSchema,
} from './agreements.ts';
import {
  approvalInputSchema,
  cancelPurchaseSchema,
  purchaseChangeSchema,
  purchaseInputSchema,
  purchaseListSchema,
  purchaseQuerySchema,
  purchaseSchema,
  quoteInputSchema,
  rejectPurchaseSchema,
} from './buying.ts';
import { dcaOverviewSchema } from './overview.ts';
import {
  budgetInputSchema,
  closeProjectSchema,
  costInputSchema,
  costListSchema,
  costQuerySchema,
  dcaChoicesSchema,
  documentInputSchema,
  documentListSchema,
  milestoneInputSchema,
  partnerInputSchema,
  projectChoicesSchema,
  projectInputSchema,
  projectListSchema,
  projectQuerySchema,
  projectSchema,
  teamInputSchema,
} from './projects.ts';
import {
  activityReportSchema,
  reportQuerySchema,
  sharedCostChangeSchema,
  sharedCostInputSchema,
} from './report.ts';
import { dcaSettingsInputSchema, savedDcaSettingsSchema } from './settings.ts';
import {
  granteeGrantsSchema,
  supportInputSchema,
  supportListSchema,
  supportQuerySchema,
  supportSchema,
} from './support.ts';
import { addProjectTask, listProjectTasks } from './tasks.ts';

const base = { audience: 'console', module: 'dca', scope: 'tenant' } as const;
const read = { ...base, permission: 'dca.records.read' } as const;
const manage = { ...base, permission: 'dca.projects.manage' } as const;
const buy = { ...base, permission: 'dca.buying.manage' } as const;
const approve = { ...base, permission: 'dca.purchases.approve', stepUp: true } as const;
const setUp = { ...base, permission: 'dca.settings.manage' } as const;

const project = { params: z.strictObject({ projectId: idSchema }) } as const;
const milestone = {
  params: z.strictObject({ projectId: idSchema, milestoneId: idSchema }),
} as const;
const teamMember = {
  params: z.strictObject({ projectId: idSchema, teamMemberId: idSchema }),
} as const;
const partner = { params: z.strictObject({ projectId: idSchema, partnerId: idSchema }) } as const;
const cost = { params: z.strictObject({ projectId: idSchema, costId: idSchema }) } as const;
const projectDocument = {
  params: z.strictObject({ projectId: idSchema, documentId: idSchema }),
} as const;
const purchase = { params: z.strictObject({ purchaseId: idSchema }) } as const;
const quote = { params: z.strictObject({ purchaseId: idSchema, quoteId: idSchema }) } as const;
const approval = {
  params: z.strictObject({ purchaseId: idSchema, purchaseApprovalId: idSchema }),
} as const;
const contract = { params: z.strictObject({ supplierContractId: idSchema }) } as const;
const contractPayment = {
  params: z.strictObject({ supplierContractId: idSchema, contractPaymentId: idSchema }),
} as const;
const support = { params: z.strictObject({ supportId: idSchema }) } as const;
const sharedCost = { params: z.strictObject({ sharedCostId: idSchema }) } as const;
const grantee = { params: z.strictObject({ granteeId: idSchema }) } as const;

const getDcaOverview = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/activities-overview',
  summary: 'Read how the work stands and what needs doing',
  responses: { 200: dcaOverviewSchema },
});

const getDcaSettings = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/activity-settings',
  summary: "Read the organisation's words and buying rules",
  responses: { 200: savedDcaSettingsSchema },
});

const setDcaSettings = defineRoute({
  ...setUp,
  method: 'PUT',
  refusesStale: true,
  path: '/console/activity-settings',
  summary: "Change the organisation's words and buying rules",
  body: dcaSettingsInputSchema,
  responses: { 200: savedDcaSettingsSchema },
});

const getDcaChoices = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/activity-choices',
  summary: 'Read the people, currencies, frameworks and programmes a form can offer',
  responses: { 200: dcaChoicesSchema },
});

const listProjects = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/projects',
  outside: { carries: 'internal', tool: 'list_projects' },
  summary: 'List projects by name, each with its budget and what is spent, promised and left',
  query: projectQuerySchema,
  responses: { 200: projectListSchema },
});

const listProjectChoices = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/project-choices',
  summary: 'List the open projects to choose one from, by name',
  responses: { 200: projectChoicesSchema },
});

const createProject = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/projects',
  summary: 'Add a project',
  body: projectInputSchema,
  responses: { 201: projectSchema },
});

const getProject = defineRoute({
  ...read,
  ...project,
  method: 'GET',
  path: '/console/projects/:projectId',
  summary: 'Read a project with its plan, people, budget and figures',
  responses: { 200: projectSchema },
});

const updateProject = defineRoute({
  ...manage,
  ...project,
  method: 'PUT',
  refusesStale: true,
  path: '/console/projects/:projectId',
  summary: 'Change a project',
  body: projectInputSchema,
  responses: { 200: projectSchema },
});

const closeProject = defineRoute({
  ...manage,
  ...project,
  method: 'POST',
  path: '/console/projects/:projectId/close',
  summary: 'Close a project, with what came of it',
  body: closeProjectSchema,
  responses: { 200: projectSchema },
});

const reopenProject = defineRoute({
  ...manage,
  ...project,
  method: 'POST',
  path: '/console/projects/:projectId/reopen',
  summary: 'Open a closed project again',
  responses: { 200: projectSchema },
});

const getProjectHistory = defineRoute({
  ...read,
  ...project,
  method: 'GET',
  path: '/console/projects/:projectId/history',
  summary: 'Read the changes to a project, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const setProjectBudget = defineRoute({
  ...manage,
  ...project,
  method: 'PUT',
  refusesStale: true,
  path: '/console/projects/:projectId/budget',
  summary: "Set a project's budget, line by line",
  body: budgetInputSchema,
  responses: { 200: projectSchema },
});

const addMilestone = defineRoute({
  ...manage,
  ...project,
  method: 'POST',
  idempotent: true,
  path: '/console/projects/:projectId/milestones',
  summary: 'Add a milestone',
  body: milestoneInputSchema,
  responses: { 200: projectSchema },
});

const updateMilestone = defineRoute({
  ...manage,
  ...milestone,
  method: 'PUT',
  refusesStale: true,
  path: '/console/projects/:projectId/milestones/:milestoneId',
  summary: 'Change a milestone, or say it was reached',
  body: milestoneInputSchema,
  responses: { 200: projectSchema },
});

const removeMilestone = defineRoute({
  ...manage,
  ...milestone,
  method: 'DELETE',
  path: '/console/projects/:projectId/milestones/:milestoneId',
  summary: 'Take out a milestone',
  responses: { 200: projectSchema },
});

const addTeamMember = defineRoute({
  ...manage,
  ...project,
  method: 'POST',
  idempotent: true,
  path: '/console/projects/:projectId/team',
  summary: 'Put a member of staff on a project',
  body: teamInputSchema,
  responses: { 200: projectSchema },
});

const removeTeamMember = defineRoute({
  ...manage,
  ...teamMember,
  method: 'DELETE',
  path: '/console/projects/:projectId/team/:teamMemberId',
  summary: 'Take a member of staff off a project',
  responses: { 200: projectSchema },
});

const addPartner = defineRoute({
  ...manage,
  ...project,
  method: 'POST',
  idempotent: true,
  path: '/console/projects/:projectId/partners',
  summary: 'Add a partner to a project',
  body: partnerInputSchema,
  responses: { 200: projectSchema },
});

const removePartner = defineRoute({
  ...manage,
  ...partner,
  method: 'DELETE',
  path: '/console/projects/:projectId/partners/:partnerId',
  summary: 'Take a partner off a project',
  responses: { 200: projectSchema },
});

const listCosts = defineRoute({
  ...read,
  ...project,
  method: 'GET',
  path: '/console/projects/:projectId/costs',
  summary: "List a project's costs, latest first",
  query: costQuerySchema,
  responses: { 200: costListSchema },
});

const recordCost = defineRoute({
  ...manage,
  ...project,
  method: 'POST',
  idempotent: true,
  path: '/console/projects/:projectId/costs',
  summary: 'Record what something cost',
  body: costInputSchema,
  responses: { 200: projectSchema },
});

const voidCost = defineRoute({
  ...manage,
  ...cost,
  method: 'POST',
  path: '/console/projects/:projectId/costs/:costId/void',
  summary: 'Take out a cost recorded in error, which stays on the record',
  responses: { 200: projectSchema },
});

const uploadActivityFile = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/activity-files',
  summary:
    'Upload a file to keep with a project, a purchase or a contract, scanned before it is stored',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: fileViewSchema },
});

const addProjectDocument = defineRoute({
  ...manage,
  ...project,
  method: 'POST',
  idempotent: true,
  path: '/console/projects/:projectId/documents',
  summary: 'Keep an uploaded file with a project, or with one of its purchases or contracts',
  body: documentInputSchema,
  responses: { 200: documentListSchema },
});

const downloadProjectDocument = defineRoute({
  ...read,
  ...projectDocument,
  method: 'GET',
  path: '/console/projects/:projectId/documents/:documentId',
  summary: 'Download a document, recording the read',
  responses: { 200: { raw: fileTypes } },
});

const removeProjectDocument = defineRoute({
  ...manage,
  ...projectDocument,
  method: 'DELETE',
  path: '/console/projects/:projectId/documents/:documentId',
  summary: 'Take out a document',
  responses: { 200: documentListSchema },
});

const listPurchases = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/purchases',
  summary: 'List what projects are buying, newest first',
  query: purchaseQuerySchema,
  responses: { 200: purchaseListSchema },
});

const createPurchase = defineRoute({
  ...buy,
  method: 'POST',
  idempotent: true,
  path: '/console/purchases',
  summary: 'Record something a project needs to buy',
  body: purchaseInputSchema,
  responses: { 201: purchaseSchema },
});

const getPurchase = defineRoute({
  ...read,
  ...purchase,
  method: 'GET',
  path: '/console/purchases/:purchaseId',
  summary: 'Read a purchase with its quotes and approvals',
  responses: { 200: purchaseSchema },
});

const updatePurchase = defineRoute({
  ...buy,
  ...purchase,
  method: 'PUT',
  refusesStale: true,
  path: '/console/purchases/:purchaseId',
  summary: 'Change what a purchase is for',
  body: purchaseChangeSchema,
  responses: { 200: purchaseSchema },
});

const cancelPurchase = defineRoute({
  ...buy,
  ...purchase,
  method: 'POST',
  path: '/console/purchases/:purchaseId/cancel',
  summary: 'Cancel a purchase that is no longer wanted',
  body: cancelPurchaseSchema,
  responses: { 200: purchaseSchema },
});

const getPurchaseHistory = defineRoute({
  ...read,
  ...purchase,
  method: 'GET',
  path: '/console/purchases/:purchaseId/history',
  summary: 'Read the changes to a purchase, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const addQuote = defineRoute({
  ...buy,
  ...purchase,
  method: 'POST',
  idempotent: true,
  path: '/console/purchases/:purchaseId/quotes',
  summary: 'Record a quote from a supplier',
  body: quoteInputSchema,
  responses: { 200: purchaseSchema },
});

const removeQuote = defineRoute({
  ...buy,
  ...quote,
  method: 'DELETE',
  path: '/console/purchases/:purchaseId/quotes/:quoteId',
  summary: 'Take out a quote',
  responses: { 200: purchaseSchema },
});

const requestPurchase = defineRoute({
  ...buy,
  ...purchase,
  method: 'POST',
  idempotent: true,
  path: '/console/purchases/:purchaseId/approvals',
  summary: 'Put a supplier forward for approval',
  body: approvalInputSchema,
  responses: { 200: purchaseSchema },
});

const approvePurchase = defineRoute({
  ...approve,
  ...approval,
  method: 'POST',
  path: '/console/purchases/:purchaseId/approvals/:purchaseApprovalId/approve',
  summary: 'Approve the supplier put forward',
  responses: { 200: purchaseSchema },
});

const rejectPurchase = defineRoute({
  ...approve,
  ...approval,
  method: 'POST',
  path: '/console/purchases/:purchaseId/approvals/:purchaseApprovalId/reject',
  summary: 'Reject the supplier put forward',
  body: rejectPurchaseSchema,
  responses: { 200: purchaseSchema },
});

const withdrawPurchase = defineRoute({
  ...buy,
  ...approval,
  method: 'POST',
  path: '/console/purchases/:purchaseId/approvals/:purchaseApprovalId/withdraw',
  summary: 'Withdraw a supplier you put forward',
  responses: { 200: purchaseSchema },
});

const listContracts = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/supplier-contracts',
  summary: 'List contracts with suppliers, soonest to end first',
  query: contractQuerySchema,
  responses: { 200: contractListSchema },
});

const createContract = defineRoute({
  ...buy,
  method: 'POST',
  idempotent: true,
  path: '/console/supplier-contracts',
  summary: 'Record a contract with a supplier',
  body: contractInputSchema,
  responses: { 201: contractSchema },
});

const getContract = defineRoute({
  ...read,
  ...contract,
  method: 'GET',
  path: '/console/supplier-contracts/:supplierContractId',
  summary: 'Read a contract with its payments',
  responses: { 200: contractSchema },
});

const updateContract = defineRoute({
  ...buy,
  ...contract,
  method: 'PUT',
  refusesStale: true,
  path: '/console/supplier-contracts/:supplierContractId',
  summary: 'Change a contract',
  body: contractChangeSchema,
  responses: { 200: contractSchema },
});

const endContract = defineRoute({
  ...buy,
  ...contract,
  method: 'POST',
  path: '/console/supplier-contracts/:supplierContractId/end',
  summary: 'Record that a contract has ended',
  body: endContractSchema,
  responses: { 200: contractSchema },
});

const getContractHistory = defineRoute({
  ...read,
  ...contract,
  method: 'GET',
  path: '/console/supplier-contracts/:supplierContractId/history',
  summary: 'Read the changes to a contract, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const addContractPayment = defineRoute({
  ...buy,
  ...contract,
  method: 'POST',
  idempotent: true,
  path: '/console/supplier-contracts/:supplierContractId/payments',
  summary: 'Plan a payment under a contract',
  body: contractPaymentInputSchema,
  responses: { 200: contractSchema },
});

const updateContractPayment = defineRoute({
  ...buy,
  ...contractPayment,
  method: 'PUT',
  refusesStale: true,
  path: '/console/supplier-contracts/:supplierContractId/payments/:contractPaymentId',
  summary: 'Change a payment still planned',
  body: contractPaymentInputSchema,
  responses: { 200: contractSchema },
});

const removeContractPayment = defineRoute({
  ...buy,
  ...contractPayment,
  method: 'DELETE',
  path: '/console/supplier-contracts/:supplierContractId/payments/:contractPaymentId',
  summary: 'Take out a payment still planned',
  responses: { 200: contractSchema },
});

const askContractPayment = defineRoute({
  ...buy,
  ...contractPayment,
  method: 'POST',
  path: '/console/supplier-contracts/:supplierContractId/payments/:contractPaymentId/ask',
  summary: 'Ask Payments to pay it',
  responses: { 200: contractSchema },
});

const recallContractPayment = defineRoute({
  ...buy,
  ...contractPayment,
  method: 'POST',
  path: '/console/supplier-contracts/:supplierContractId/payments/:contractPaymentId/recall',
  summary:
    'Plan a payment again: one Payments has not put in a run, or one recorded as paid in error',
  responses: { 200: contractSchema },
});

const recordContractPayment = defineRoute({
  ...buy,
  ...contractPayment,
  method: 'POST',
  path: '/console/supplier-contracts/:supplierContractId/payments/:contractPaymentId/paid',
  summary: 'Record the day a payment was made some other way',
  body: contractPaidSchema,
  responses: { 200: contractSchema },
});

const listSupport = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/grantee-support',
  summary: 'List help given to grantees, latest first',
  query: supportQuerySchema,
  responses: { 200: supportListSchema },
});

const recordSupport = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/grantee-support',
  summary: 'Record help given to a grantee',
  body: supportInputSchema,
  responses: { 201: supportSchema },
});

const updateSupport = defineRoute({
  ...manage,
  ...support,
  method: 'PUT',
  refusesStale: true,
  path: '/console/grantee-support/:supportId',
  summary: 'Correct help recorded',
  body: supportInputSchema,
  responses: { 200: supportSchema },
});

const removeSupport = defineRoute({
  ...manage,
  ...support,
  method: 'DELETE',
  path: '/console/grantee-support/:supportId',
  summary: 'Take out help recorded in error',
  responses: { 204: null },
});

const listGranteeGrants = defineRoute({
  ...read,
  ...grantee,
  method: 'GET',
  path: '/console/grantees/:granteeId/grants',
  summary: "List a grantee's grants, to say which one the help was about",
  responses: { 200: granteeGrantsSchema },
});

const getActivityReport = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/activity-report',
  summary: 'Read what each charitable activity cost in a financial year',
  query: reportQuerySchema,
  responses: { 200: activityReportSchema },
});

const addSharedCost = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/activity-shared-costs',
  summary: 'Add a cost to share between the charitable activities',
  body: sharedCostInputSchema,
  responses: { 200: activityReportSchema },
});

const updateSharedCost = defineRoute({
  ...manage,
  ...sharedCost,
  method: 'PUT',
  refusesStale: true,
  path: '/console/activity-shared-costs/:sharedCostId',
  summary: 'Change a shared cost',
  body: sharedCostChangeSchema,
  responses: { 200: activityReportSchema },
});

const removeSharedCost = defineRoute({
  ...manage,
  ...sharedCost,
  method: 'DELETE',
  path: '/console/activity-shared-costs/:sharedCostId',
  summary: 'Take out a shared cost',
  responses: { 200: activityReportSchema },
});

export const dcaRoutes = {
  getDcaOverview,
  getDcaSettings,
  setDcaSettings,
  getDcaChoices,
  listProjects,
  listProjectChoices,
  createProject,
  getProject,
  updateProject,
  closeProject,
  reopenProject,
  getProjectHistory,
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
  uploadActivityFile,
  addProjectDocument,
  downloadProjectDocument,
  removeProjectDocument,
  listPurchases,
  createPurchase,
  getPurchase,
  updatePurchase,
  cancelPurchase,
  getPurchaseHistory,
  addQuote,
  removeQuote,
  requestPurchase,
  approvePurchase,
  rejectPurchase,
  withdrawPurchase,
  listContracts,
  createContract,
  getContract,
  updateContract,
  endContract,
  getContractHistory,
  addContractPayment,
  updateContractPayment,
  removeContractPayment,
  askContractPayment,
  recallContractPayment,
  recordContractPayment,
  listSupport,
  recordSupport,
  updateSupport,
  removeSupport,
  listGranteeGrants,
  getActivityReport,
  addSharedCost,
  updateSharedCost,
  removeSharedCost,
  listProjectTasks,
  addProjectTask,
} as const;
