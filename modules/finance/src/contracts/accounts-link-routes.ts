// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The routes of the link to the accounts package (issue 389). Members who
// read payments see where it stands and what was sent. Members who set it
// up choose the package, its credentials and where things go, after signing
// in again. Members who send choose what goes. The credentials are taken
// and never given back.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  accountsCodesSchema,
  accountsFileDetailSchema,
  accountsFileInputSchema,
  accountsFileListSchema,
  accountsFileQuerySchema,
  accountsFileTextSchema,
} from './accounts-file.ts';
import { fileLayoutSchema } from './accounts-layout.ts';
import {
  accountsChoicesSchema,
  accountsCredentialsSchema,
  accountsLinkInputSchema,
  accountsLinkSettingsSchema,
  accountsMappingInputSchema,
  accountsOverviewSchema,
  accountsRecordDetailSchema,
  accountsRecordListSchema,
  accountsRecordQuerySchema,
  accountsSignInAnswerSchema,
  accountsSignInSchema,
  leaveOutInputSchema,
  readyListSchema,
  readyQuerySchema,
  sendAnswerSchema,
  sendInputSchema,
} from './accounts-link.ts';

const base = { audience: 'console', module: 'finance', scope: 'tenant' } as const;
const read = { ...base, permission: 'finance.payments.read' } as const;
const manage = { ...base, permission: 'finance.accounts.manage', stepUp: true } as const;
const send = { ...base, permission: 'finance.accounts.send' } as const;

const record = { params: z.strictObject({ recordId: idSchema }) } as const;
const file = { params: z.strictObject({ fileId: idSchema }) } as const;

const getAccountsOverview = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/payments/accounts-link',
  summary: 'Read where the link to the accounts package stands',
  responses: { 200: accountsOverviewSchema },
});

const createAccountsLink = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/payments/accounts-link',
  summary: 'Link to an accounts package',
  body: accountsLinkInputSchema,
  responses: { 201: accountsOverviewSchema },
});

const setAccountsCredentials = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/payments/accounts-link/credentials',
  summary: 'Enter new credentials for the accounts package',
  body: accountsCredentialsSchema,
  responses: { 200: accountsOverviewSchema },
});

const startAccountsSignIn = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/payments/accounts-link/sign-in',
  summary: 'Begin signing in to an accounts package that asks a person to',
  responses: { 200: accountsSignInSchema },
});

const finishAccountsSignIn = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/payments/accounts-link/sign-in/finish',
  summary: 'Take what the accounts package sent the member back with',
  body: accountsSignInAnswerSchema,
  responses: { 200: accountsOverviewSchema },
});

const setAccountsSettings = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/payments/accounts-link/settings',
  summary: 'Choose what is sent to the accounts package and where it goes',
  body: accountsLinkSettingsSchema,
  responses: { 200: accountsOverviewSchema },
});

const endAccountsLink = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/payments/accounts-link/end',
  summary: 'End the link and delete its credentials, keeping what was sent',
  responses: { 200: accountsOverviewSchema },
});

const refreshAccountsLink = defineRoute({
  ...send,
  method: 'POST',
  path: '/console/payments/accounts-link/refresh',
  summary: 'Read the accounts, categories and what was sent again from the accounts package',
  responses: { 200: accountsOverviewSchema },
});

const getAccountsChoices = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/payments/accounts-link/choices',
  summary:
    "Read the package's accounts and categories, and what each programme and fund is sent to",
  responses: { 200: accountsChoicesSchema },
});

const setAccountsMapping = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/payments/accounts-link/mappings',
  summary: 'Choose the account and category for a programme, a fund or a kind of money owed',
  body: accountsMappingInputSchema,
  responses: { 200: accountsChoicesSchema },
});

const listAccountsReady = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/payments/accounts-link/ready',
  summary: 'List what is ready to send, oldest first',
  query: readyQuerySchema,
  responses: { 200: readyListSchema },
});

const sendAccountsRecords = defineRoute({
  ...send,
  method: 'POST',
  path: '/console/payments/accounts-link/send',
  summary: 'Send records to the accounts package',
  body: sendInputSchema,
  responses: { 200: sendAnswerSchema },
});

const leaveOutAccountsRecords = defineRoute({
  ...send,
  method: 'POST',
  path: '/console/payments/accounts-link/leave-out',
  summary: 'Leave records out, with a reason',
  body: leaveOutInputSchema,
  responses: { 200: sendAnswerSchema },
});

const listAccountsRecords = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/payments/accounts-link/records',
  summary: 'List what was sent or left out, newest first',
  query: accountsRecordQuerySchema,
  responses: { 200: accountsRecordListSchema },
});

const getAccountsRecord = defineRoute({
  ...read,
  ...record,
  method: 'GET',
  path: '/console/payments/accounts-link/records/:recordId',
  summary: 'Read one record, with what was sent and what the accounts package says',
  responses: { 200: accountsRecordDetailSchema },
});

const getAccountsRecordHistory = defineRoute({
  ...read,
  ...record,
  method: 'GET',
  path: '/console/payments/accounts-link/records/:recordId/history',
  summary: 'Read what happened to a record, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const retryAccountsRecord = defineRoute({
  ...send,
  ...record,
  method: 'POST',
  path: '/console/payments/accounts-link/records/:recordId/retry',
  summary: 'Try a refused record again, coded as the link is set up now',
  responses: { 200: accountsRecordDetailSchema },
});

const putBackAccountsRecord = defineRoute({
  ...send,
  ...record,
  method: 'POST',
  path: '/console/payments/accounts-link/records/:recordId/put-back',
  summary: 'Put a record that was left out, or refused, back on the list to send',
  responses: { 200: accountsOverviewSchema },
});

const putRightAccountsRecord = defineRoute({
  ...send,
  ...record,
  method: 'POST',
  path: '/console/payments/accounts-link/records/:recordId/put-right',
  summary: 'Say that a difference has been put right in the accounts, where nothing can read them',
  responses: { 200: accountsRecordDetailSchema },
});

const setAccountsCodes = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/payments/accounts-link/codes',
  summary: "Enter the package's accounts and categories by hand, for a file to use",
  body: accountsCodesSchema,
  responses: { 200: accountsChoicesSchema },
});

const setAccountsLayout = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/payments/accounts-link/layout',
  summary: 'Choose the columns and formats of the file',
  body: fileLayoutSchema,
  responses: { 200: accountsOverviewSchema },
});

const listAccountsFiles = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/payments/accounts-link/files',
  summary: 'List the files made, newest first',
  query: accountsFileQuerySchema,
  responses: { 200: accountsFileListSchema },
});

const makeAccountsFile = defineRoute({
  ...send,
  method: 'POST',
  idempotent: true,
  path: '/console/payments/accounts-link/files',
  summary: 'Make a file of what is ready',
  body: accountsFileInputSchema,
  responses: { 201: accountsFileDetailSchema },
});

const getAccountsFile = defineRoute({
  ...read,
  ...file,
  method: 'GET',
  path: '/console/payments/accounts-link/files/:fileId',
  summary: 'Read one file: what is in it, and its first lines',
  responses: { 200: accountsFileDetailSchema },
});

const getAccountsFileText = defineRoute({
  ...send,
  ...file,
  method: 'GET',
  path: '/console/payments/accounts-link/files/:fileId/text',
  summary: 'Download a file, laid out as it is set up now',
  responses: { 200: accountsFileTextSchema },
});

const getAccountsFileHistory = defineRoute({
  ...read,
  ...file,
  method: 'GET',
  path: '/console/payments/accounts-link/files/:fileId/history',
  summary: 'Read what happened to a file, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const importedAccountsFile = defineRoute({
  ...send,
  ...file,
  method: 'POST',
  path: '/console/payments/accounts-link/files/:fileId/imported',
  summary: 'Say that a file has been imported',
  responses: { 200: accountsFileDetailSchema },
});

const notImportedAccountsFile = defineRoute({
  ...send,
  ...file,
  method: 'POST',
  path: '/console/payments/accounts-link/files/:fileId/not-imported',
  summary: 'Say that a file marked as imported was not',
  responses: { 200: accountsFileDetailSchema },
});

const takeBackAccountsFile = defineRoute({
  ...send,
  ...file,
  method: 'POST',
  path: '/console/payments/accounts-link/files/:fileId/take-back',
  summary: 'Take a file back, so that everything in it is ready again',
  responses: { 200: accountsFileDetailSchema },
});

export const accountsLinkRoutes = {
  getAccountsOverview,
  createAccountsLink,
  setAccountsCredentials,
  startAccountsSignIn,
  finishAccountsSignIn,
  setAccountsSettings,
  endAccountsLink,
  refreshAccountsLink,
  getAccountsChoices,
  setAccountsMapping,
  listAccountsReady,
  sendAccountsRecords,
  leaveOutAccountsRecords,
  listAccountsRecords,
  getAccountsRecord,
  getAccountsRecordHistory,
  retryAccountsRecord,
  putBackAccountsRecord,
  putRightAccountsRecord,
  setAccountsCodes,
  setAccountsLayout,
  listAccountsFiles,
  makeAccountsFile,
  getAccountsFile,
  getAccountsFileText,
  getAccountsFileHistory,
  importedAccountsFile,
  notImportedAccountsFile,
  takeBackAccountsFile,
} as const;
