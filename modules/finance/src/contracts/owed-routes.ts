// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The routes of money owed back (issue 390). Members who read payments read
// it. Members who record money owed set it up, agree dates, record what
// comes in, chase the payer and ask to write off what is left. Members who
// approve write-offs decide them, after signing in again. Whoever asked can
// never approve their own.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  owedChangeSchema,
  owedChaseNoteSchema,
  owedCloseSchema,
  owedDetailSchema,
  owedChoicesQuerySchema,
  owedChoicesSchema,
  owedInputSchema,
  owedListQuerySchema,
  owedListSchema,
  owedOverviewSchema,
  owedPlanInputSchema,
  owedReceiptInputSchema,
  owedReminderChoicesSchema,
  owedReminderSchema,
  owedSettingsInputSchema,
  savedOwedSettingsSchema,
} from './owed.ts';
import { rejectRunSchema } from './schemas.ts';
import { owedTaskRoutes } from './tasks.ts';

const base = { audience: 'console', module: 'finance', scope: 'tenant' } as const;
const read = { ...base, permission: 'finance.payments.read' } as const;
const manage = { ...base, permission: 'finance.owed.manage' } as const;
const approve = { ...base, permission: 'finance.write_offs.approve', stepUp: true } as const;

const owed = { params: z.strictObject({ owedId: idSchema }) } as const;
const receipt = { params: z.strictObject({ owedId: idSchema, receiptId: idSchema }) } as const;
const writeOff = { params: z.strictObject({ owedId: idSchema, writeOffId: idSchema }) } as const;

const getOwedOverview = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/payments/owed-overview',
  summary: 'Read what is owed to the organisation, how late it is and what came in',
  responses: { 200: owedOverviewSchema },
});

const getOwedSettings = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/payments/owed-settings',
  summary: "Read the organisation's kinds of money owed and its reminders",
  responses: { 200: savedOwedSettingsSchema },
});

const setOwedSettings = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/payments/owed-settings',
  summary: "Change the organisation's kinds of money owed and its reminders",
  body: owedSettingsInputSchema,
  responses: { 200: savedOwedSettingsSchema },
});

const getOwedChoices = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/payments/owed-choices',
  summary: 'Read what money owed may be recorded with: currencies, and one payer’s grants',
  query: owedChoicesQuerySchema,
  responses: { 200: owedChoicesSchema },
});

const listOwed = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/payments/owed',
  summary: 'List money owed, what is late first',
  query: owedListQuerySchema,
  responses: { 200: owedListSchema },
});

const createOwed = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/payments/owed',
  summary: 'Record money owed to the organisation, with the dates it is due',
  body: owedInputSchema,
  responses: { 201: owedDetailSchema },
});

const getOwed = defineRoute({
  ...read,
  ...owed,
  method: 'GET',
  path: '/console/payments/owed/:owedId',
  summary: 'Read money owed, with its dates, what has come in and how it was chased',
  responses: { 200: owedDetailSchema },
});

const changeOwed = defineRoute({
  ...manage,
  ...owed,
  method: 'PUT',
  refusesStale: true,
  path: '/console/payments/owed/:owedId',
  summary: 'Put right what money owed is for, its reference or the date it was agreed',
  body: owedChangeSchema,
  responses: { 200: owedDetailSchema },
});

const getOwedHistory = defineRoute({
  ...read,
  ...owed,
  method: 'GET',
  path: '/console/payments/owed/:owedId/history',
  summary: 'Read the changes to money owed, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const planOwed = defineRoute({
  ...manage,
  ...owed,
  method: 'POST',
  idempotent: true,
  path: '/console/payments/owed/:owedId/plans',
  summary: 'Agree new dates for money owed, keeping the old ones',
  body: owedPlanInputSchema,
  responses: { 200: owedDetailSchema },
});

const receiveOwed = defineRoute({
  ...manage,
  ...owed,
  method: 'POST',
  idempotent: true,
  path: '/console/payments/owed/:owedId/receipts',
  summary: 'Record money that came in for money owed',
  body: owedReceiptInputSchema,
  responses: { 200: owedDetailSchema },
});

const voidOwedReceipt = defineRoute({
  ...manage,
  ...receipt,
  method: 'POST',
  path: '/console/payments/owed/:owedId/receipts/:receiptId/void',
  summary: 'Take back out a receipt recorded in error',
  responses: { 200: owedDetailSchema },
});

const noteOwedChase = defineRoute({
  ...manage,
  ...owed,
  method: 'POST',
  idempotent: true,
  path: '/console/payments/owed/:owedId/chases',
  summary: 'Note a call, a letter or a meeting about money owed',
  body: owedChaseNoteSchema,
  responses: { 200: owedDetailSchema },
});

const getOwedReminderChoices = defineRoute({
  ...manage,
  ...owed,
  method: 'GET',
  path: '/console/payments/owed/:owedId/reminder-choices',
  summary: 'Read who a reminder can go to and its wording, filled in',
  responses: { 200: owedReminderChoicesSchema },
});

const sendOwedReminder = defineRoute({
  ...manage,
  ...owed,
  method: 'POST',
  idempotent: true,
  path: '/console/payments/owed/:owedId/reminders',
  summary: 'Email a reminder about money owed',
  body: owedReminderSchema,
  responses: { 200: owedDetailSchema },
});

const requestOwedWriteOff = defineRoute({
  ...manage,
  ...owed,
  method: 'POST',
  idempotent: true,
  path: '/console/payments/owed/:owedId/write-offs',
  summary: 'Ask to write off what is still owed',
  body: owedCloseSchema,
  responses: { 200: owedDetailSchema },
});

const approveOwedWriteOff = defineRoute({
  ...approve,
  ...writeOff,
  method: 'POST',
  path: '/console/payments/owed/:owedId/write-offs/:writeOffId/approve',
  summary: 'Approve writing off what is still owed',
  responses: { 200: owedDetailSchema },
});

const rejectOwedWriteOff = defineRoute({
  ...approve,
  ...writeOff,
  method: 'POST',
  path: '/console/payments/owed/:owedId/write-offs/:writeOffId/reject',
  summary: 'Reject writing off what is still owed',
  body: rejectRunSchema,
  responses: { 200: owedDetailSchema },
});

const withdrawOwedWriteOff = defineRoute({
  ...manage,
  ...writeOff,
  method: 'POST',
  path: '/console/payments/owed/:owedId/write-offs/:writeOffId/withdraw',
  summary: 'Withdraw your own request to write off what is still owed',
  responses: { 200: owedDetailSchema },
});

const cancelOwed = defineRoute({
  ...manage,
  ...owed,
  method: 'POST',
  path: '/console/payments/owed/:owedId/cancel',
  summary: 'Cancel money owed that was recorded in error, while nothing has come in',
  body: owedCloseSchema,
  responses: { 200: owedDetailSchema },
});

const reopenOwed = defineRoute({
  ...manage,
  ...owed,
  method: 'POST',
  path: '/console/payments/owed/:owedId/reopen',
  summary: 'Open money owed again after it was written off or cancelled',
  responses: { 200: owedDetailSchema },
});

export const owedRoutes = {
  getOwedOverview,
  getOwedSettings,
  setOwedSettings,
  getOwedChoices,
  listOwed,
  createOwed,
  getOwed,
  changeOwed,
  getOwedHistory,
  planOwed,
  receiveOwed,
  voidOwedReceipt,
  noteOwedChase,
  getOwedReminderChoices,
  sendOwedReminder,
  requestOwedWriteOff,
  approveOwedWriteOff,
  rejectOwedWriteOff,
  withdrawOwedWriteOff,
  cancelOwed,
  reopenOwed,
  ...owedTaskRoutes,
} as const;
