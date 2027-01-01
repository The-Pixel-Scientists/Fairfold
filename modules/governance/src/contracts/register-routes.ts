// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The registers' routes (#394, ADR 0069), console only.
//
// - Members who view governance records read the risk register; those who
//   keep it add, change, review, close and open risks.
// - Every member of staff reads the policies in force and says they have.
//   Those who keep policies read and write every version, and record an
//   approval.
// - Incidents have two permissions of their own, one to read and one to keep.
// - Any member of staff declares interests of their own, and confirms them.
// - Letting a trustee into the portal gives an account access, so it needs
//   its own permission and step-up, as an invitation to the team does.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes, fileViewSchema, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { recordTaskRoutes } from '@pixel-scientists/domain/tasks';
import { z } from 'zod';

import {
  incidentInputSchema,
  incidentListSchema,
  incidentNoticeInputSchema,
  incidentQuerySchema,
  incidentSchema,
} from './incidents.ts';
import {
  policyApprovalSchema,
  policyDraftSchema,
  policyInputSchema,
  policyLibrarySchema,
  policyListSchema,
  policyQuerySchema,
  policyReadSchema,
  policySchema,
  policyToReadSchema,
} from './policies.ts';
import {
  registerChoicesSchema,
  registerSettingsInputSchema,
  savedRegisterSettingsSchema,
} from './registers.ts';
import {
  riskCloseSchema,
  riskInputSchema,
  riskListSchema,
  riskQuerySchema,
  riskReviewSchema,
  riskSchema,
  riskUpdateSchema,
} from './risks.ts';
import { dateSchema } from './schemas.ts';
import {
  ownInterestInputSchema,
  ownInterestsSchema,
  trusteeAccessListSchema,
  trusteeInviteSchema,
} from './trustees.ts';

const base = { audience: 'console', module: 'governance', scope: 'tenant' } as const;
const read = { ...base, permission: 'governance.records.read' } as const;
const settings = { ...base, permission: 'governance.settings.manage' } as const;
const risks = { ...base, permission: 'governance.risks.manage' } as const;
const library = { ...base, permission: 'governance.policies.read' } as const;
const policies = { ...base, permission: 'governance.policies.manage' } as const;
const seeIncidents = { ...base, permission: 'governance.incidents.read' } as const;
const incidents = { ...base, permission: 'governance.incidents.manage' } as const;
const own = { ...base, permission: 'governance.interests.declare' } as const;
const trustees = { ...base, permission: 'governance.trustees.manage' } as const;

const risk = { params: z.strictObject({ riskId: idSchema }) } as const;
const policy = { params: z.strictObject({ policyId: idSchema }) } as const;
const incident = { params: z.strictObject({ incidentId: idSchema }) } as const;

export const getRegisterSettings = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/governance-settings',
  summary: "Read the registers' words, categories and rules",
  responses: { 200: savedRegisterSettingsSchema },
});

export const setRegisterSettings = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  path: '/console/governance-settings',
  summary: "Change the registers' words, categories and rules",
  body: registerSettingsInputSchema,
  responses: { 200: savedRegisterSettingsSchema },
});

export const listRisks = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/board-risks',
  outside: { carries: 'internal', tool: 'list_risks' },
  summary:
    'List risks, the highest first, with the picture of the register now and over the last year',
  query: riskQuerySchema,
  responses: { 200: riskListSchema },
});

export const getRisk = defineRoute({
  ...read,
  ...risk,
  method: 'GET',
  path: '/console/board-risks/:riskId',
  summary: 'Read a risk with how it was judged at each review',
  responses: { 200: riskSchema },
});

export const getRiskHistory = defineRoute({
  ...read,
  ...risk,
  method: 'GET',
  path: '/console/board-risks/:riskId/history',
  summary: 'Read the changes to a risk, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const createRisk = defineRoute({
  ...risks,
  method: 'POST',
  idempotent: true,
  path: '/console/board-risks',
  summary: 'Add a risk to the register',
  body: riskInputSchema,
  responses: { 201: riskSchema },
});

export const updateRisk = defineRoute({
  ...risks,
  ...risk,
  method: 'PUT',
  refusesStale: true,
  path: '/console/board-risks/:riskId',
  summary: "Change a risk's wording, owner, response, controls or target",
  body: riskUpdateSchema,
  responses: { 200: riskSchema },
});

export const reviewRisk = defineRoute({
  ...risks,
  ...risk,
  method: 'POST',
  refusesStale: true,
  path: '/console/board-risks/:riskId/review',
  summary: 'Record how a risk is judged today, and when to look again',
  body: riskReviewSchema,
  responses: { 200: riskSchema },
});

export const closeRisk = defineRoute({
  ...risks,
  ...risk,
  method: 'POST',
  path: '/console/board-risks/:riskId/close',
  summary: 'Close a risk, saying why',
  body: riskCloseSchema,
  responses: { 200: riskSchema },
});

export const reopenRisk = defineRoute({
  ...risks,
  ...risk,
  method: 'POST',
  path: '/console/board-risks/:riskId/reopen',
  summary: 'Open a closed risk again',
  responses: { 200: riskSchema },
});

export const listRiskChoices = defineRoute({
  ...risks,
  method: 'GET',
  path: '/console/board-risk-choices',
  summary: 'List who may own a risk and the groups that may watch it',
  responses: { 200: registerChoicesSchema },
});

export const listPolicyChoices = defineRoute({
  ...policies,
  method: 'GET',
  path: '/console/policy-choices',
  summary: 'List who may own a policy and the groups that may approve it',
  responses: { 200: registerChoicesSchema },
});

export const listIncidentChoices = defineRoute({
  ...incidents,
  method: 'GET',
  path: '/console/incident-choices',
  summary: 'List who may deal with an incident and the open risks it may be about',
  responses: { 200: registerChoicesSchema },
});

export const listPolicies = defineRoute({
  ...policies,
  method: 'GET',
  path: '/console/policies',
  summary: 'List policies with their versions in force, reviews and who has read them',
  query: policyQuerySchema,
  responses: { 200: policyListSchema },
});

export const getPolicy = defineRoute({
  ...policies,
  ...policy,
  method: 'GET',
  path: '/console/policies/:policyId',
  summary: 'Read a policy with every version and who has read the one in force',
  responses: { 200: policySchema },
});

export const getPolicyHistory = defineRoute({
  ...policies,
  ...policy,
  method: 'GET',
  path: '/console/policies/:policyId/history',
  summary: 'Read the changes to a policy, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const createPolicy = defineRoute({
  ...policies,
  method: 'POST',
  idempotent: true,
  path: '/console/policies',
  summary: 'Add a policy',
  body: policyInputSchema,
  responses: { 201: policySchema },
});

export const updatePolicy = defineRoute({
  ...policies,
  ...policy,
  method: 'PUT',
  refusesStale: true,
  path: '/console/policies/:policyId',
  summary: "Change a policy's title, owner, review and who is asked to read it",
  body: policyInputSchema,
  responses: { 200: policySchema },
});

export const savePolicyDraft = defineRoute({
  ...policies,
  ...policy,
  method: 'PUT',
  refusesStale: true,
  path: '/console/policies/:policyId/draft',
  summary: 'Write the draft of the next version, making one if there is none',
  body: policyDraftSchema,
  responses: { 200: policySchema },
});

export const discardPolicyDraft = defineRoute({
  ...policies,
  ...policy,
  method: 'DELETE',
  path: '/console/policies/:policyId/draft',
  summary: 'Remove the draft of the next version',
  responses: { 200: policySchema },
});

export const approvePolicy = defineRoute({
  ...policies,
  ...policy,
  method: 'POST',
  refusesStale: true,
  path: '/console/policies/:policyId/approve',
  summary: 'Record that the draft was approved, and when it takes effect',
  body: policyApprovalSchema,
  responses: { 200: policySchema },
});

export const retirePolicy = defineRoute({
  ...policies,
  ...policy,
  method: 'POST',
  path: '/console/policies/:policyId/retire',
  summary: 'Retire a policy, which keeps its versions and who read them',
  responses: { 200: policySchema },
});

export const listPolicyDecisions = defineRoute({
  ...policies,
  ...policy,
  method: 'GET',
  path: '/console/policies/:policyId/decisions',
  summary: "List the approving group's latest decisions, to name the one that approved the draft",
  responses: {
    200: z.object({
      decisions: z.array(z.object({ id: idSchema, title: z.string(), decidedOn: dateSchema })),
    }),
  },
});

export const uploadPolicyFile = defineRoute({
  ...policies,
  method: 'POST',
  idempotent: true,
  path: '/console/policy-files',
  summary: 'Upload a file for the draft of a policy, scanned before it is stored',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: fileViewSchema },
});

export const downloadPolicyVersion = defineRoute({
  ...policies,
  params: z.strictObject({ policyId: idSchema, versionId: idSchema }),
  method: 'GET',
  path: '/console/policies/:policyId/versions/:versionId/file',
  summary: 'Download the file of one version of a policy, recording the read',
  responses: { 200: { raw: fileTypes } },
});

export const getPolicyLibrary = defineRoute({
  ...library,
  method: 'GET',
  path: '/console/policy-library',
  summary: 'List the policies in force, saying which the caller is asked to read',
  responses: { 200: policyLibrarySchema },
});

export const readPolicy = defineRoute({
  ...library,
  ...policy,
  method: 'GET',
  path: '/console/policy-library/:policyId',
  summary: 'Read a policy in force',
  responses: { 200: policyToReadSchema },
});

export const downloadPolicy = defineRoute({
  ...library,
  ...policy,
  method: 'GET',
  path: '/console/policy-library/:policyId/file',
  summary: 'Download the file of a policy in force, recording the read',
  responses: { 200: { raw: fileTypes } },
});

export const confirmPolicyRead = defineRoute({
  ...library,
  ...policy,
  method: 'POST',
  path: '/console/policy-library/:policyId/read',
  summary: 'Say that the caller has read the version in force',
  body: policyReadSchema,
  responses: { 200: policyToReadSchema },
});

export const listIncidents = defineRoute({
  ...seeIncidents,
  method: 'GET',
  path: '/console/incidents',
  summary: 'List incidents, the latest first, with how many there have been over time',
  query: incidentQuerySchema,
  responses: { 200: incidentListSchema },
});

export const getIncident = defineRoute({
  ...seeIncidents,
  ...incident,
  method: 'GET',
  path: '/console/incidents/:incidentId',
  summary: 'Read an incident, recording the read',
  responses: { 200: incidentSchema },
});

export const getIncidentHistory = defineRoute({
  ...seeIncidents,
  ...incident,
  method: 'GET',
  path: '/console/incidents/:incidentId/history',
  summary: 'Read the changes to an incident, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const createIncident = defineRoute({
  ...incidents,
  method: 'POST',
  idempotent: true,
  path: '/console/incidents',
  summary: 'Record an incident',
  body: incidentInputSchema,
  responses: { 201: incidentSchema },
});

export const updateIncident = defineRoute({
  ...incidents,
  ...incident,
  method: 'PUT',
  refusesStale: true,
  path: '/console/incidents/:incidentId',
  summary: 'Change what an incident says, who deals with it or the risk it bears on',
  body: incidentInputSchema,
  responses: { 200: incidentSchema },
});

export const closeIncident = defineRoute({
  ...incidents,
  ...incident,
  method: 'POST',
  path: '/console/incidents/:incidentId/close',
  summary: 'Close an incident, once it says what was done',
  responses: { 200: incidentSchema },
});

export const reopenIncident = defineRoute({
  ...incidents,
  ...incident,
  method: 'POST',
  path: '/console/incidents/:incidentId/reopen',
  summary: 'Open a closed incident again',
  responses: { 200: incidentSchema },
});

export const addIncidentNotice = defineRoute({
  ...incidents,
  ...incident,
  method: 'POST',
  path: '/console/incidents/:incidentId/notices',
  summary: 'Record an outside body that was told',
  body: incidentNoticeInputSchema,
  responses: { 200: incidentSchema },
});

export const removeIncidentNotice = defineRoute({
  ...incidents,
  params: z.strictObject({ incidentId: idSchema, noticeId: idSchema }),
  method: 'DELETE',
  path: '/console/incidents/:incidentId/notices/:noticeId',
  summary: 'Remove an outside body recorded in error',
  responses: { 200: incidentSchema },
});

export const getOwnInterests = defineRoute({
  ...own,
  method: 'GET',
  path: '/console/own-interests',
  summary: 'Read what the caller has declared, and when they last confirmed it',
  responses: { 200: ownInterestsSchema },
});

export const declareOwnInterest = defineRoute({
  ...own,
  method: 'POST',
  path: '/console/own-interests',
  summary: 'Declare an interest of the caller',
  body: ownInterestInputSchema,
  responses: { 200: ownInterestsSchema },
});

export const endOwnInterest = defineRoute({
  ...own,
  params: z.strictObject({ interestId: idSchema }),
  method: 'POST',
  path: '/console/own-interests/:interestId/end',
  summary: 'End an interest the caller declared, from today',
  responses: { 200: ownInterestsSchema },
});

export const confirmOwnInterests = defineRoute({
  ...own,
  method: 'POST',
  path: '/console/own-interests/confirm',
  summary: 'Confirm that what the register holds about the caller is right',
  responses: { 200: ownInterestsSchema },
});

export const listTrusteeAccess = defineRoute({
  ...trustees,
  method: 'GET',
  path: '/console/trustee-access',
  summary: 'List everyone who holds a seat, with their access to the portal and their declarations',
  responses: { 200: trusteeAccessListSchema },
});

export const inviteTrustee = defineRoute({
  ...trustees,
  method: 'POST',
  path: '/console/trustee-access',
  stepUp: true,
  summary: "Invite a person who holds a seat to the portal's trustee pages",
  body: trusteeInviteSchema,
  responses: { 200: trusteeAccessListSchema },
});

export const endTrusteeAccess = defineRoute({
  ...trustees,
  params: z.strictObject({ accessId: idSchema }),
  method: 'POST',
  path: '/console/trustee-access/:accessId/end',
  stepUp: true,
  summary: "End a person's access to the portal's trustee pages, or their invitation",
  responses: { 200: trusteeAccessListSchema },
});

const riskTasks = recordTaskRoutes({
  module: 'governance',
  permission: 'governance.records.read',
  path: '/console/board-risks/:riskId/tasks',
  params: risk.params,
  record: 'a risk',
});
const incidentTasks = recordTaskRoutes({
  module: 'governance',
  permission: 'governance.incidents.read',
  path: '/console/incidents/:incidentId/tasks',
  params: incident.params,
  record: 'an incident',
});
export const listRiskTasks = riskTasks.list;
export const addRiskTask = riskTasks.add;
export const listIncidentTasks = incidentTasks.list;
export const addIncidentTask = incidentTasks.add;

export const registerRoutes = {
  getRegisterSettings,
  setRegisterSettings,
  listRisks,
  getRisk,
  getRiskHistory,
  createRisk,
  updateRisk,
  reviewRisk,
  closeRisk,
  reopenRisk,
  listPolicies,
  getPolicy,
  getPolicyHistory,
  createPolicy,
  updatePolicy,
  savePolicyDraft,
  discardPolicyDraft,
  approvePolicy,
  retirePolicy,
  listPolicyDecisions,
  uploadPolicyFile,
  downloadPolicyVersion,
  getPolicyLibrary,
  readPolicy,
  downloadPolicy,
  confirmPolicyRead,
  listIncidents,
  getIncident,
  getIncidentHistory,
  createIncident,
  updateIncident,
  closeIncident,
  reopenIncident,
  addIncidentNotice,
  removeIncidentNotice,
  getOwnInterests,
  declareOwnInterest,
  endOwnInterest,
  confirmOwnInterests,
  listTrusteeAccess,
  inviteTrustee,
  endTrusteeAccess,
  listRiskChoices,
  listPolicyChoices,
  listIncidentChoices,
  listRiskTasks,
  addRiskTask,
  listIncidentTasks,
  addIncidentTask,
} as const;
