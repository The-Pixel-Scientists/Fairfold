// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API and asks of it. Defined once, here, so
// useLoad reads again only when the page asks it to.

import { apiBasePath, call, upload } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { keepingOthers } from '@pixel-scientists/ui/tool';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import {
  contractQuerySchema,
  dcaRoutes as routes,
  dcaSettingsSchema,
  projectQuerySchema,
  purchaseQuerySchema,
  supportQuerySchema,
} from '../contracts/index.ts';
import type {
  ApprovalInput,
  BudgetInput,
  ContractChange,
  ContractInput,
  ContractPaid,
  ContractPaymentInput,
  CostInput,
  DcaSettingsInput,
  EndContract,
  MilestoneInput,
  PartnerInput,
  ProjectInput,
  PurchaseChange,
  PurchaseInput,
  QuoteInput,
  SavedDcaSettings,
  SharedCostChange,
  SharedCostInput,
  SupportInput,
  TeamInput,
} from '../contracts/index.ts';

/** The address's search as a query, or none where someone edited it into something else. */
function queryFrom<T>(
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  search: string,
): T | Record<string, never> {
  const parsed = schema.safeParse(Object.fromEntries(new URLSearchParams(search)));
  return parsed.success ? parsed.data : {};
}

export const loadSettings = () => call(routes.getDcaSettings, {});
export const loadChoices = () => call(routes.getDcaChoices, {});
/** Changes the parts given, and keeps what a colleague has changed since `settings` was read. */
export const saveSettings = keepingOthers<SavedDcaSettings, DcaSettingsInput>({
  load: loadSettings,
  input: (settings) => dcaSettingsSchema.parse(settings),
  send: (body, options) => call(routes.setDcaSettings, { body }, options),
});

/** The organisation's words, and the people and records a form can offer. */
export async function loadFormChoices() {
  const [settings, choices] = await Promise.all([loadSettings(), loadChoices()]);
  return { settings, choices };
}

export type FormChoices = Awaited<ReturnType<typeof loadFormChoices>>;

export async function loadLanding(search: string) {
  const [overview, list, { words }] = await Promise.all([
    call(routes.getDcaOverview, {}),
    call(routes.listProjects, { query: queryFrom(projectQuerySchema, search) }),
    loadSettings(),
  ]);
  return { overview, list, words };
}

const oneProject = (projectId: string) => call(routes.getProject, { params: { projectId } });

export async function loadProject(projectId: string) {
  const [project, offered] = await Promise.all([oneProject(projectId), loadFormChoices()]);
  return { project, ...offered };
}

export async function loadProjectForm(projectId: string) {
  const [offered, project] = await Promise.all([
    loadFormChoices(),
    projectId === '' ? null : oneProject(projectId),
  ]);
  return { ...offered, project };
}

export const saveProject = (projectId: string | null, body: ProjectInput, options: OpenedAt) =>
  projectId === null
    ? call(routes.createProject, { body })
    : call(routes.updateProject, { params: { projectId }, body }, options);
export const closeProject = (projectId: string, note: string) =>
  call(routes.closeProject, { params: { projectId }, body: { note } });
export const reopenProject = (projectId: string) =>
  call(routes.reopenProject, { params: { projectId } });
export const loadProjectHistory = (projectId: string, query: RecordHistoryQuery) =>
  call(routes.getProjectHistory, { params: { projectId }, query });
export const setBudget = (projectId: string, body: BudgetInput, options: OpenedAt) =>
  call(routes.setProjectBudget, { params: { projectId }, body }, options);

export const saveMilestone = (
  projectId: string,
  milestoneId: string | null,
  body: MilestoneInput,
  options: OpenedAt,
) =>
  milestoneId === null
    ? call(routes.addMilestone, { params: { projectId }, body })
    : call(routes.updateMilestone, { params: { projectId, milestoneId }, body }, options);
export const removeMilestone = (projectId: string, milestoneId: string) =>
  call(routes.removeMilestone, { params: { projectId, milestoneId } });
export const addTeamMember = (projectId: string, body: TeamInput) =>
  call(routes.addTeamMember, { params: { projectId }, body });
export const removeTeamMember = (projectId: string, teamMemberId: string) =>
  call(routes.removeTeamMember, { params: { projectId, teamMemberId } });
export const addPartner = (projectId: string, body: PartnerInput) =>
  call(routes.addPartner, { params: { projectId }, body });
export const removePartner = (projectId: string, partnerId: string) =>
  call(routes.removePartner, { params: { projectId, partnerId } });

/** `key` is the project's id, the page of its costs and the category to show, with slashes between. */
export const loadCosts = (key: string) => {
  const [projectId = '', page = '1', category = ''] = key.split('/');
  return call(routes.listCosts, {
    params: { projectId },
    query: { page: Number(page), category },
  });
};
export const addCost = (projectId: string, body: CostInput) =>
  call(routes.recordCost, { params: { projectId }, body });
export const voidCost = (projectId: string, costId: string) =>
  call(routes.voidCost, { params: { projectId, costId } });

/** What a project's page shows of its buying, contracts and help given: the first page of each. */
export async function loadProjectRecords(project: string) {
  const [purchases, contracts, support] = await Promise.all([
    call(routes.listPurchases, { query: { project, show: 'all' } }),
    call(routes.listContracts, { query: { project, show: 'all' } }),
    call(routes.listSupport, { query: { project } }),
  ]);
  return { purchases, contracts, support };
}

/** Where a document downloads from, made from ids alone. */
export const documentHref = (projectId: string, documentId: string) =>
  `${apiBasePath}${routes.downloadProjectDocument.path
    .replace(':projectId', encodeURIComponent(projectId))
    .replace(':documentId', encodeURIComponent(documentId))}`;
export const uploadFile = (file: File) => upload(routes.uploadActivityFile, {}, file);
export const addDocument = (
  projectId: string,
  body: Parameters<typeof call<typeof routes.addProjectDocument>>[1]['body'],
) => call(routes.addProjectDocument, { params: { projectId }, body });
export const removeDocument = (projectId: string, documentId: string) =>
  call(routes.removeProjectDocument, { params: { projectId, documentId } });

export const loadPurchases = (search: string) =>
  call(routes.listPurchases, { query: queryFrom(purchaseQuerySchema, search) });
export const loadPurchase = (purchaseId: string) =>
  call(routes.getPurchase, { params: { purchaseId } });
export async function loadPurchaseForm(purchaseId: string) {
  const [settings, { projects }, purchase] = await Promise.all([
    loadSettings(),
    call(routes.listProjectChoices, {}),
    purchaseId === '' ? null : loadPurchase(purchaseId),
  ]);
  return { settings, projects, purchase };
}
export const createPurchase = (body: PurchaseInput) => call(routes.createPurchase, { body });
export const changePurchase = (purchaseId: string, body: PurchaseChange, options: OpenedAt) =>
  call(routes.updatePurchase, { params: { purchaseId }, body }, options);
export const cancelPurchase = (purchaseId: string, reason: string) =>
  call(routes.cancelPurchase, { params: { purchaseId }, body: { reason } });
export const loadPurchaseHistory = (purchaseId: string, query: RecordHistoryQuery) =>
  call(routes.getPurchaseHistory, { params: { purchaseId }, query });
export const addQuote = (purchaseId: string, body: QuoteInput) =>
  call(routes.addQuote, { params: { purchaseId }, body });
export const removeQuote = (purchaseId: string, quoteId: string) =>
  call(routes.removeQuote, { params: { purchaseId, quoteId } });
export const askApproval = (purchaseId: string, body: ApprovalInput) =>
  call(routes.requestPurchase, { params: { purchaseId }, body });
export const approvePurchase = (purchaseId: string, purchaseApprovalId: string) =>
  call(routes.approvePurchase, { params: { purchaseId, purchaseApprovalId } });
export const rejectPurchase = (
  purchaseId: string,
  purchaseApprovalId: string,
  body: Parameters<typeof call<typeof routes.rejectPurchase>>[1]['body'],
) => call(routes.rejectPurchase, { params: { purchaseId, purchaseApprovalId }, body });
export const withdrawPurchase = (purchaseId: string, purchaseApprovalId: string) =>
  call(routes.withdrawPurchase, { params: { purchaseId, purchaseApprovalId } });

export const loadContracts = (search: string) =>
  call(routes.listContracts, { query: queryFrom(contractQuerySchema, search) });
export const loadContract = (supplierContractId: string) =>
  call(routes.getContract, { params: { supplierContractId } });
/** `key` is the contract to change, or the purchase a new one follows from, with a slash between. */
export async function loadContractForm(key: string) {
  const [contractId = '', purchaseId = ''] = key.split('/');
  const [settings, { projects }, contract, purchase] = await Promise.all([
    loadSettings(),
    call(routes.listProjectChoices, {}),
    contractId === '' ? null : loadContract(contractId),
    purchaseId === '' ? null : loadPurchase(purchaseId),
  ]);
  return { settings, projects, contract, purchase };
}
export const createContract = (body: ContractInput) => call(routes.createContract, { body });
export const changeContract = (
  supplierContractId: string,
  body: ContractChange,
  options: OpenedAt,
) => call(routes.updateContract, { params: { supplierContractId }, body }, options);
export const endContract = (supplierContractId: string, body: EndContract) =>
  call(routes.endContract, { params: { supplierContractId }, body });
export const loadContractHistory = (supplierContractId: string, query: RecordHistoryQuery) =>
  call(routes.getContractHistory, { params: { supplierContractId }, query });
export const savePayment = (
  supplierContractId: string,
  contractPaymentId: string | null,
  body: ContractPaymentInput,
  options: OpenedAt,
) =>
  contractPaymentId === null
    ? call(routes.addContractPayment, { params: { supplierContractId }, body })
    : call(
        routes.updateContractPayment,
        { params: { supplierContractId, contractPaymentId }, body },
        options,
      );
export const removePayment = (supplierContractId: string, contractPaymentId: string) =>
  call(routes.removeContractPayment, { params: { supplierContractId, contractPaymentId } });
export const askPayment = (supplierContractId: string, contractPaymentId: string) =>
  call(routes.askContractPayment, { params: { supplierContractId, contractPaymentId } });
export const recallPayment = (supplierContractId: string, contractPaymentId: string) =>
  call(routes.recallContractPayment, { params: { supplierContractId, contractPaymentId } });
export const recordPaid = (
  supplierContractId: string,
  contractPaymentId: string,
  body: ContractPaid,
) =>
  call(routes.recordContractPayment, { params: { supplierContractId, contractPaymentId }, body });

export async function loadSupport(search: string) {
  const [list, { words }] = await Promise.all([
    call(routes.listSupport, { query: queryFrom(supportQuerySchema, search) }),
    loadSettings(),
  ]);
  return { list, words };
}
export const loadGrantSupport = (grant: string) => call(routes.listSupport, { query: { grant } });
export async function loadSupportForm() {
  const [{ words }, { staff }, { projects }] = await Promise.all([
    loadSettings(),
    loadChoices(),
    call(routes.listProjectChoices, {}),
  ]);
  return { words, staff, projects };
}
export const loadGranteeGrants = (granteeId: string) =>
  granteeId === ''
    ? Promise.resolve({ grants: [] })
    : call(routes.listGranteeGrants, { params: { granteeId } });
export const saveSupport = (supportId: string | null, body: SupportInput, options: OpenedAt) =>
  supportId === null
    ? call(routes.recordSupport, { body })
    : call(routes.updateSupport, { params: { supportId }, body }, options);
export const removeSupport = (supportId: string) =>
  call(routes.removeSupport, { params: { supportId } });

export const loadReport = (year: string) =>
  call(routes.getActivityReport, { query: /^\d{4}-\d{2}-\d{2}$/.test(year) ? { year } : {} });
export const addSharedCost = (body: SharedCostInput) => call(routes.addSharedCost, { body });
export const changeSharedCost = (sharedCostId: string, body: SharedCostChange, options: OpenedAt) =>
  call(routes.updateSharedCost, { params: { sharedCostId }, body }, options);
export const removeSharedCost = (sharedCostId: string) =>
  call(routes.removeSharedCost, { params: { sharedCostId } });
