// SPDX-License-Identifier: AGPL-3.0-or-later
//
// passport's routes (ADR 0004, ADR 0084): the console's, over the whole
// tenant, and an applicant's, for an application of their own. The acting
// member always comes from the session.
//
// The organisation's side:
// - Members who view the profile read it, its documents and what was shared.
// - Members who keep the profile change it and prepare a share.
// - Members who approve shares send one, refuse one and stop a funder.
//   Approving asks for a recent sign-in.
// - Members who set the profile up name its kinds of document.
//
// The funder's side:
// - Members who ask for profiles make requests and codes, and the sets of
//   questions they start from.
// - Members who view shared profiles read what came back. Each read is recorded.
// - An applicant makes a code for their own application, where the funder
//   offers it.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes, fileViewSchema, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  documentInputSchema,
  documentKindInputSchema,
  documentKindListSchema,
  documentKindSchema,
  documentKindUpdateSchema,
  documentUpdateSchema,
  documentVersionInputSchema,
  profileDocumentSchema,
  versionExpirySchema,
} from './documents.ts';
import {
  bankEvidenceInputSchema,
  bankEvidenceSchema,
  extraDetailInputSchema,
  extraDetailSchema,
  organisationProfileSchema,
  profileDetailsSchema,
  profileInputSchema,
  profilePersonInputSchema,
  profilePersonSchema,
  profilePersonUpdateSchema,
  profileYearInputSchema,
  profileYearSchema,
  startProfileSchema,
} from './profile.ts';
import {
  applicantCodeSchema,
  applicantShareSchema,
  askAgainSchema,
  connectionListSchema,
  connectionSchema,
  linkPersonSchema,
  openCodeSchema,
  profileRequestInputSchema,
  profileRequestSchema,
  receivedPersonSchema,
  receivedProfileSchema,
  approveShareSchema,
  refuseShareSchema,
  requestCodeSchema,
  requestListSchema,
  requestQuerySchema,
  requestTemplateInputSchema,
  requestTemplateListSchema,
  requestTemplateSchema,
  shareChoicesSchema,
  shareListSchema,
  shareQuerySchema,
  shareSchema,
} from './sharing.ts';

const base = { audience: 'console', module: 'passport', scope: 'tenant' } as const;
const read = { ...base, permission: 'passport.profile.read' } as const;
const manage = { ...base, permission: 'passport.profile.manage' } as const;
const approve = { ...base, permission: 'passport.shares.approve' } as const;
const settings = { ...base, permission: 'passport.settings.manage' } as const;
const ask = { ...base, permission: 'passport.requests.manage' } as const;
const received = { ...base, permission: 'passport.received.read' } as const;

const at = '/console/organisation-profile';
const detail = { params: z.strictObject({ detailId: idSchema }) } as const;
const person = { params: z.strictObject({ entryId: idSchema }) } as const;
const year = { params: z.strictObject({ yearId: idSchema }) } as const;
const account = { params: z.strictObject({ accountId: idSchema }) } as const;
const document = { params: z.strictObject({ documentId: idSchema }) } as const;
const version = { params: z.strictObject({ documentId: idSchema, versionId: idSchema }) } as const;
const kind = { params: z.strictObject({ kindId: idSchema }) } as const;
const share = { params: z.strictObject({ shareId: idSchema }) } as const;
const connection = { params: z.strictObject({ connectionId: idSchema }) } as const;
const request = { params: z.strictObject({ requestId: idSchema }) } as const;
const template = { params: z.strictObject({ templateId: idSchema }) } as const;
const profile = { params: z.strictObject({ receivedId: idSchema }) } as const;

const gone = { 204: null } as const;

export const getProfile = defineRoute({
  ...read,
  method: 'GET',
  path: at,
  summary: "Read the organisation's profile and what it still needs",
  responses: { 200: organisationProfileSchema },
});

export const startProfile = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: at,
  summary: "Start the organisation's profile, with the usual kinds of document",
  body: startProfileSchema,
  responses: { 201: profileDetailsSchema },
});

export const updateProfile = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: at,
  summary: "Change the profile's details",
  body: profileInputSchema,
  responses: { 200: profileDetailsSchema },
});

export const confirmProfile = defineRoute({
  ...manage,
  method: 'POST',
  path: `${at}/confirm`,
  summary: 'Say that everything in the profile is right today',
  responses: { 200: profileDetailsSchema },
});

export const getProfileHistory = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/:profileId/history`,
  params: z.strictObject({ profileId: idSchema }),
  summary: "Read the changes to the profile's details, newest first",
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const addExtraDetail = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: `${at}/extra-details`,
  summary: "Add a detail of the organisation's own",
  body: extraDetailInputSchema,
  responses: { 201: extraDetailSchema },
});

export const updateExtraDetail = defineRoute({
  ...manage,
  ...detail,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/extra-details/:detailId`,
  summary: "Change a detail of the organisation's own",
  body: extraDetailInputSchema,
  responses: { 200: extraDetailSchema },
});

export const removeExtraDetail = defineRoute({
  ...manage,
  ...detail,
  method: 'DELETE',
  path: `${at}/extra-details/:detailId`,
  summary: "Remove a detail of the organisation's own",
  responses: gone,
});

export const addProfilePerson = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: `${at}/people`,
  summary: 'Add somebody on record, or somebody new, to the profile',
  body: profilePersonInputSchema,
  responses: { 201: profilePersonSchema },
});

export const updateProfilePerson = defineRoute({
  ...manage,
  ...person,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/people/:entryId`,
  summary: 'Change what somebody does and when',
  body: profilePersonUpdateSchema,
  responses: { 200: profilePersonSchema },
});

export const removeProfilePerson = defineRoute({
  ...manage,
  ...person,
  method: 'DELETE',
  path: `${at}/people/:entryId`,
  summary: 'Take somebody out of the profile who was added by mistake',
  responses: gone,
});

export const addProfileYear = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: `${at}/years`,
  summary: "Add a financial year's figures",
  body: profileYearInputSchema,
  responses: { 201: profileYearSchema },
});

export const updateProfileYear = defineRoute({
  ...manage,
  ...year,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/years/:yearId`,
  summary: "Change a financial year's figures",
  body: profileYearInputSchema,
  responses: { 200: profileYearSchema },
});

export const removeProfileYear = defineRoute({
  ...manage,
  ...year,
  method: 'DELETE',
  path: `${at}/years/:yearId`,
  summary: "Remove a financial year's figures",
  responses: gone,
});

export const addBankEvidence = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: `${at}/bank-evidence`,
  summary: 'Add evidence of a bank account: its name, its bank and its last 4 digits',
  body: bankEvidenceInputSchema,
  responses: { 201: bankEvidenceSchema },
});

export const updateBankEvidence = defineRoute({
  ...manage,
  ...account,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/bank-evidence/:accountId`,
  summary: 'Change evidence of a bank account',
  body: bankEvidenceInputSchema,
  responses: { 200: bankEvidenceSchema },
});

export const removeBankEvidence = defineRoute({
  ...manage,
  ...account,
  method: 'DELETE',
  path: `${at}/bank-evidence/:accountId`,
  summary: 'Remove evidence of a bank account',
  responses: gone,
});

export const uploadProfileFile = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: `${at}/files`,
  summary: 'Upload a file for a document, scanned before it is stored',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: fileViewSchema },
});

export const addDocument = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: `${at}/documents`,
  summary: 'Add a document with its first version',
  body: documentInputSchema,
  responses: { 201: profileDocumentSchema },
});

export const getDocument = defineRoute({
  ...read,
  ...document,
  method: 'GET',
  path: `${at}/documents/:documentId`,
  summary: 'Read a document, every version it has had and who they went to',
  responses: { 200: profileDocumentSchema },
});

export const updateDocument = defineRoute({
  ...manage,
  ...document,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/documents/:documentId`,
  summary: "Change a document's title or kind, or say it is no longer in use",
  body: documentUpdateSchema,
  responses: { 200: profileDocumentSchema },
});

export const addDocumentVersion = defineRoute({
  ...manage,
  ...document,
  method: 'POST',
  idempotent: true,
  path: `${at}/documents/:documentId/versions`,
  summary: 'Add a newer version of a document, which becomes the one in use',
  body: documentVersionInputSchema,
  responses: { 201: profileDocumentSchema },
});

export const setVersionExpiry = defineRoute({
  ...manage,
  ...version,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/documents/:documentId/versions/:versionId/expiry`,
  summary: 'Put right the day a version runs out',
  body: versionExpirySchema,
  responses: { 200: profileDocumentSchema },
});

export const downloadDocumentVersion = defineRoute({
  ...read,
  ...version,
  method: 'GET',
  path: `${at}/documents/:documentId/versions/:versionId/file`,
  summary: "Download a version's file, recording the read",
  responses: { 200: { raw: fileTypes } },
});

export const getDocumentHistory = defineRoute({
  ...read,
  ...document,
  method: 'GET',
  path: `${at}/documents/:documentId/history`,
  summary: 'Read the changes to a document, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const listDocumentKinds = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/document-kinds`,
  summary: 'List the kinds of document the organisation keeps, archived ones last',
  responses: { 200: documentKindListSchema },
});

export const addDocumentKind = defineRoute({
  ...settings,
  method: 'POST',
  idempotent: true,
  path: `${at}/document-kinds`,
  summary: 'Add a kind of document',
  body: documentKindInputSchema,
  responses: { 201: documentKindSchema },
});

export const updateDocumentKind = defineRoute({
  ...settings,
  ...kind,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/document-kinds/:kindId`,
  summary: 'Rename, change or archive a kind of document',
  body: documentKindUpdateSchema,
  responses: { 200: documentKindSchema },
});

export const profileRoutes = {
  getProfile,
  startProfile,
  updateProfile,
  confirmProfile,
  getProfileHistory,
  addExtraDetail,
  updateExtraDetail,
  removeExtraDetail,
  addProfilePerson,
  updateProfilePerson,
  removeProfilePerson,
  addProfileYear,
  updateProfileYear,
  removeProfileYear,
  addBankEvidence,
  updateBankEvidence,
  removeBankEvidence,
  uploadProfileFile,
  addDocument,
  getDocument,
  updateDocument,
  addDocumentVersion,
  setVersionExpiry,
  downloadDocumentVersion,
  getDocumentHistory,
  listDocumentKinds,
  addDocumentKind,
  updateDocumentKind,
} as const;

// Sharing, on the organisation's side.

export const openShare = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/profile-shares/open',
  summary: "Open a funder's request with the code it gave, which works once",
  body: openCodeSchema,
  responses: { 201: shareSchema },
});

export const listShares = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/profile-shares',
  summary: 'List what funders asked for and what was shared, newest first',
  query: shareQuerySchema,
  responses: { 200: shareListSchema },
});

export const getShare = defineRoute({
  ...read,
  ...share,
  method: 'GET',
  path: '/console/profile-shares/:shareId',
  summary: 'Read a share: what was asked, and exactly what goes or went',
  responses: { 200: shareSchema },
});

export const chooseShare = defineRoute({
  ...manage,
  ...share,
  method: 'PUT',
  refusesStale: true,
  path: '/console/profile-shares/:shareId',
  summary: 'Choose which sections and documents go',
  body: shareChoicesSchema,
  responses: { 200: shareSchema },
});

export const approveShare = defineRoute({
  ...approve,
  ...share,
  method: 'POST',
  stepUp: true,
  path: '/console/profile-shares/:shareId/approve',
  summary: 'Approve a share and give the funder its own copy',
  body: approveShareSchema,
  responses: { 200: shareSchema },
});

export const refuseShare = defineRoute({
  ...approve,
  ...share,
  method: 'POST',
  path: '/console/profile-shares/:shareId/refuse',
  summary: 'Refuse a share, so nothing goes',
  body: refuseShareSchema,
  responses: { 200: shareSchema },
});

export const listConnections = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/profile-connections',
  summary: 'List the funders the organisation has opened a request from',
  responses: { 200: connectionListSchema },
});

export const stopConnection = defineRoute({
  ...approve,
  ...connection,
  method: 'POST',
  path: '/console/profile-connections/:connectionId/stop',
  summary: 'Stop sharing with a funder: it cannot ask again, and anything waiting is refused',
  responses: { 200: connectionSchema },
});

export const allowConnection = defineRoute({
  ...approve,
  ...connection,
  method: 'POST',
  path: '/console/profile-connections/:connectionId/allow',
  summary: 'Let a funder ask again',
  responses: { 200: connectionSchema },
});

// Sharing, on the funder's side.

export const makeRequest = defineRoute({
  ...ask,
  method: 'POST',
  idempotent: true,
  path: '/console/profile-requests',
  summary: 'Ask an organisation for its profile. It needs a code before it can be opened',
  body: profileRequestInputSchema,
  responses: { 201: profileRequestSchema },
});

export const listRequests = defineRoute({
  ...received,
  method: 'GET',
  path: '/console/profile-requests',
  summary: 'List requests for profiles, newest first',
  query: requestQuerySchema,
  responses: { 200: requestListSchema },
});

export const getRequest = defineRoute({
  ...received,
  ...request,
  method: 'GET',
  path: '/console/profile-requests/:requestId',
  summary: 'Read a request for a profile',
  responses: { 200: profileRequestSchema },
});

export const makeCode = defineRoute({
  ...ask,
  ...request,
  method: 'POST',
  path: '/console/profile-requests/:requestId/code',
  summary: 'Make a code for an open request and show it once, so any before it stops working',
  responses: { 200: requestCodeSchema },
});

export const cancelRequest = defineRoute({
  ...ask,
  ...request,
  method: 'POST',
  path: '/console/profile-requests/:requestId/cancel',
  summary: 'Cancel an open request',
  responses: { 200: profileRequestSchema },
});

export const getReceivedProfile = defineRoute({
  ...received,
  ...profile,
  method: 'GET',
  path: '/console/received-profiles/:receivedId',
  summary: 'Read a profile an organisation shared, recording the read',
  responses: { 200: receivedProfileSchema },
});

export const downloadReceivedDocument = defineRoute({
  ...received,
  params: z.strictObject({ receivedId: idSchema, documentId: idSchema }),
  method: 'GET',
  path: '/console/received-profiles/:receivedId/documents/:documentId',
  summary: 'Download a shared document, recording the read',
  responses: { 200: { raw: fileTypes } },
});

export const askAgain = defineRoute({
  ...ask,
  ...profile,
  method: 'POST',
  idempotent: true,
  path: '/console/received-profiles/:receivedId/ask-again',
  summary: 'Ask the same organisation for a newer copy, without a code',
  body: askAgainSchema,
  responses: { 201: profileRequestSchema },
});

export const linkReceivedPerson = defineRoute({
  ...ask,
  params: z.strictObject({ receivedId: idSchema, entryId: idSchema }),
  method: 'PUT',
  refusesStale: true,
  path: '/console/received-profiles/:receivedId/people/:entryId',
  summary: 'Match somebody in a shared profile to a person on record, or undo it',
  body: linkPersonSchema,
  responses: { 200: receivedPersonSchema },
});

export const listRequestTemplates = defineRoute({
  ...received,
  method: 'GET',
  path: '/console/profile-request-templates',
  summary: 'List the sets of questions a request can start from',
  responses: { 200: requestTemplateListSchema },
});

export const addRequestTemplate = defineRoute({
  ...ask,
  method: 'POST',
  idempotent: true,
  path: '/console/profile-request-templates',
  summary: 'Save a set of questions',
  body: requestTemplateInputSchema,
  responses: { 201: requestTemplateSchema },
});

export const updateRequestTemplate = defineRoute({
  ...ask,
  ...template,
  method: 'PUT',
  refusesStale: true,
  path: '/console/profile-request-templates/:templateId',
  summary: 'Change a set of questions',
  body: requestTemplateInputSchema,
  responses: { 200: requestTemplateSchema },
});

export const removeRequestTemplate = defineRoute({
  ...ask,
  ...template,
  method: 'DELETE',
  path: '/console/profile-request-templates/:templateId',
  summary: 'Remove a set of questions',
  responses: gone,
});

const mine = {
  audience: 'portal',
  module: 'passport',
  permission: 'passport.requests.open',
  scope: 'own_application',
  params: z.strictObject({ applicationId: idSchema }),
} as const;

export const getApplicantShare = defineRoute({
  ...mine,
  method: 'GET',
  path: '/portal/applications/:applicationId/profile-request',
  summary:
    'Read whether an applicant may send their profile with an application, and how it stands',
  responses: { 200: applicantShareSchema },
});

export const makeApplicantCode = defineRoute({
  ...mine,
  method: 'POST',
  path: '/portal/applications/:applicationId/profile-request',
  summary:
    "Make a code for sending the applicant's profile and show it once, so any before it stops working",
  responses: { 200: applicantCodeSchema },
});

export const sharingRoutes = {
  openShare,
  listShares,
  getShare,
  chooseShare,
  approveShare,
  refuseShare,
  listConnections,
  stopConnection,
  allowConnection,
  makeRequest,
  listRequests,
  getRequest,
  makeCode,
  cancelRequest,
  getReceivedProfile,
  downloadReceivedDocument,
  askAgain,
  linkReceivedPerson,
  listRequestTemplates,
  addRequestTemplate,
  updateRequestTemplate,
  removeRequestTemplate,
  getApplicantShare,
  makeApplicantCode,
} as const;

export const passportRoutes = { ...profileRoutes, ...sharingRoutes } as const;
