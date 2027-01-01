// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's routes (ADR 0004): console only, over the whole tenant,
// each under one of the Fundraising permissions. The acting member always
// comes from the session.
//
// - Members who view Fundraising read every list, page and figure.
// - Members who record gifts keep gifts, promises, legacies, declarations
//   and thank-yous, and take in files.
// - Members who plan campaigns keep campaigns and the pipeline.
// - Members who claim Gift Aid make up a claim, download its schedule and
//   say what HMRC paid, after signing in again. Nothing is sent to HMRC.
// - Members who set Fundraising up change its words and letters.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import { askInputSchema, askListSchema, askQuerySchema, askSchema, moveAskSchema } from './asks.ts';
import {
  campaignInputSchema,
  campaignListSchema,
  campaignQuerySchema,
  campaignSchema,
  closeCampaignSchema,
} from './campaigns.ts';
import {
  claimInputSchema,
  claimQuerySchema,
  claimScheduleSchema,
  claimSchema,
  declarationChangeSchema,
  declarationInputSchema,
  declarationSchema,
  endDeclarationSchema,
  giftAidSchema,
  scheduleQuerySchema,
  sentClaimSchema,
  settledClaimSchema,
} from './gift-aid.ts';
import {
  fundraisingChoicesSchema,
  giftInputSchema,
  giftListSchema,
  giftQuerySchema,
  giftSchema,
  voidGiftSchema,
} from './gifts.ts';
import {
  giftImportedSchema,
  giftImportListSchema,
  giftImportSchema,
  importCheckedSchema,
  importCheckSchema,
} from './imports.ts';
import {
  legacyInputSchema,
  legacyListSchema,
  legacyQuerySchema,
  legacySchema,
} from './legacies.ts';
import {
  letterListSchema,
  letterQuerySchema,
  letterSchema,
  thankedSchema,
  thankInputSchema,
  thanksListSchema,
  thanksQuerySchema,
} from './letters.ts';
import { fundraisingOverviewSchema } from './overview.ts';
import {
  paymentFileListSchema,
  paymentFileSchema,
  paymentFileTakenSchema,
} from './payment-files.ts';
import {
  depositListSchema,
  depositQuerySchema,
  depositSchema,
  matchPaymentSchema,
  paidInInputSchema,
  paymentListSchema,
  paymentQuerySchema,
  paymentRowSchema,
  paymentsDoneSchema,
  paymentSourceChangeSchema,
  paymentSourceInputSchema,
  paymentSourceKeySchema,
  paymentSourceListSchema,
  paymentSourceSchema,
  recordPaymentsSchema,
  leavePaymentsOutSchema,
  somePaymentsSchema,
  toPayInQuerySchema,
  toPayInSchema,
} from './payments.ts';
import {
  promiseInputSchema,
  promiseListSchema,
  promiseQuerySchema,
  promiseSchema,
  stopPromiseSchema,
} from './promises.ts';
import { fundraisingSettingsInputSchema, savedFundraisingSettingsSchema } from './settings.ts';
import { claimSmallDonationsSchema, smallDonationsSchema } from './small-donations.ts';
import { supporterListSchema, supporterQuerySchema, supporterSchema } from './supporters.ts';
import { addAskTask, listAskTasks } from './tasks.ts';

const base = { audience: 'console', module: 'fundraising', scope: 'tenant' } as const;
const read = { ...base, permission: 'fundraising.records.read' } as const;
const give = { ...base, permission: 'fundraising.gifts.manage' } as const;
const plan = { ...base, permission: 'fundraising.campaigns.manage' } as const;
const claims = { ...base, permission: 'fundraising.claims.manage', stepUp: true } as const;
const setUp = { ...base, permission: 'fundraising.settings.manage' } as const;

const supporter = { params: z.strictObject({ supporterId: idSchema }) } as const;
const gift = { params: z.strictObject({ giftId: idSchema }) } as const;
const promise = { params: z.strictObject({ promiseId: idSchema }) } as const;
const legacy = { params: z.strictObject({ legacyId: idSchema }) } as const;
const campaign = { params: z.strictObject({ campaignId: idSchema }) } as const;
const ask = { params: z.strictObject({ askId: idSchema }) } as const;
const declaration = { params: z.strictObject({ declarationId: idSchema }) } as const;
const claim = { params: z.strictObject({ claimId: idSchema }) } as const;
const letter = { params: z.strictObject({ letterId: idSchema }) } as const;
const payment = { params: z.strictObject({ paymentId: idSchema }) } as const;
const paymentSource = { params: z.strictObject({ paymentSourceId: idSchema }) } as const;
const deposit = { params: z.strictObject({ depositId: idSchema }) } as const;
const connect = { ...setUp, stepUp: true } as const;
const claimLine = {
  params: z.strictObject({ claimId: idSchema, claimLineId: idSchema }),
} as const;

const getFundraisingOverview = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fundraising-overview',
  summary: 'Read what came in this year and what needs doing',
  responses: { 200: fundraisingOverviewSchema },
});

const getFundraisingSettings = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fundraising-settings',
  summary: "Read the organisation's words, letters and Gift Aid details",
  responses: { 200: savedFundraisingSettingsSchema },
});

const setFundraisingSettings = defineRoute({
  ...setUp,
  method: 'PUT',
  refusesStale: true,
  path: '/console/fundraising-settings',
  summary: "Change the organisation's words, letters and Gift Aid details",
  body: fundraisingSettingsInputSchema,
  responses: { 200: savedFundraisingSettingsSchema },
});

const getFundraisingChoices = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fundraising-choices',
  summary: 'Read the campaigns, funds, people and currencies a form can offer',
  responses: { 200: fundraisingChoicesSchema },
});

const listSupporters = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/supporters',
  summary: 'List the people and organisations that give, with what each has given',
  query: supporterQuerySchema,
  responses: { 200: supporterListSchema },
});

const getSupporter = defineRoute({
  ...read,
  ...supporter,
  method: 'GET',
  path: '/console/supporters/:supporterId',
  summary: "Read a supporter's giving, promises, declarations and thank-yous",
  responses: { 200: supporterSchema },
});

const listGifts = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/gifts',
  summary: 'List gifts, latest first, each with where it stands for Gift Aid',
  query: giftQuerySchema,
  responses: { 200: giftListSchema },
});

const recordGift = defineRoute({
  ...give,
  method: 'POST',
  idempotent: true,
  path: '/console/gifts',
  summary: 'Record a gift',
  body: giftInputSchema,
  responses: { 201: giftSchema },
});

const getGift = defineRoute({
  ...read,
  ...gift,
  method: 'GET',
  path: '/console/gifts/:giftId',
  summary: 'Read a gift',
  responses: { 200: giftSchema },
});

const updateGift = defineRoute({
  ...give,
  ...gift,
  method: 'PUT',
  refusesStale: true,
  path: '/console/gifts/:giftId',
  summary: 'Change a gift',
  body: giftInputSchema,
  responses: { 200: giftSchema },
});

const voidGift = defineRoute({
  ...give,
  ...gift,
  method: 'POST',
  path: '/console/gifts/:giftId/void',
  summary: 'Take out a gift recorded by mistake or paid back, which stays on the record',
  body: voidGiftSchema,
  responses: { 200: giftSchema },
});

const getGiftHistory = defineRoute({
  ...read,
  ...gift,
  method: 'GET',
  path: '/console/gifts/:giftId/history',
  summary: 'Read the changes to a gift, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const checkGiftImport = defineRoute({
  ...give,
  method: 'POST',
  path: '/console/gift-imports/check',
  summary: 'Check the gifts in a file against what is already recorded, and record nothing',
  body: importCheckSchema,
  responses: { 200: importCheckedSchema },
});

const importGifts = defineRoute({
  ...give,
  method: 'POST',
  idempotent: true,
  path: '/console/gift-imports',
  summary: 'Record the gifts in a file',
  body: giftImportSchema,
  responses: { 201: giftImportedSchema },
});

const listGiftImports = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/gift-imports',
  summary: 'List the files of gifts taken in, latest first',
  responses: { 200: giftImportListSchema },
});

const takePaymentFile = defineRoute({
  ...give,
  method: 'POST',
  idempotent: true,
  path: '/console/payment-files',
  summary: 'Take in the payments in a giving site’s file, to be checked',
  body: paymentFileSchema,
  responses: { 201: paymentFileTakenSchema },
});

const listPaymentFiles = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/payment-files',
  summary: 'List the giving sites’ files taken in, latest first',
  responses: { 200: paymentFileListSchema },
});

const listPaymentSources = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/payment-sources',
  summary: 'List the payment services Fairfold reads, and whether each is working',
  responses: { 200: paymentSourceListSchema },
});

const connectPaymentSource = defineRoute({
  ...connect,
  method: 'POST',
  idempotent: true,
  path: '/console/payment-sources',
  summary: "Connect the organisation's own account with a payment service",
  body: paymentSourceInputSchema,
  responses: { 201: paymentSourceSchema },
});

const getPaymentSource = defineRoute({
  ...read,
  ...paymentSource,
  method: 'GET',
  path: '/console/payment-sources/:paymentSourceId',
  summary: 'Read a connection to a payment service',
  responses: { 200: paymentSourceSchema },
});

const updatePaymentSource = defineRoute({
  ...connect,
  ...paymentSource,
  method: 'PUT',
  refusesStale: true,
  path: '/console/payment-sources/:paymentSourceId',
  summary: 'Change what a gift from a payment service is recorded with',
  body: paymentSourceChangeSchema,
  responses: { 200: paymentSourceSchema },
});

const setPaymentSourceKey = defineRoute({
  ...connect,
  ...paymentSource,
  method: 'POST',
  path: '/console/payment-sources/:paymentSourceId/key',
  summary: 'Give a connection another key for the same account',
  body: paymentSourceKeySchema,
  responses: { 200: paymentSourceSchema },
});

const endPaymentSource = defineRoute({
  ...connect,
  ...paymentSource,
  method: 'POST',
  path: '/console/payment-sources/:paymentSourceId/end',
  summary: 'Disconnect a payment service and delete its key',
  responses: { 200: paymentSourceSchema },
});

const readPaymentSource = defineRoute({
  ...give,
  ...paymentSource,
  method: 'POST',
  path: '/console/payment-sources/:paymentSourceId/read',
  summary: 'Ask a payment service for new payments now',
  responses: { 200: paymentSourceSchema },
});

const getPaymentSourceHistory = defineRoute({
  ...read,
  ...paymentSource,
  method: 'GET',
  path: '/console/payment-sources/:paymentSourceId/history',
  summary: 'Read the changes to a connection, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const listPayments = defineRoute({
  ...give,
  method: 'GET',
  path: '/console/gift-payments',
  summary: 'List payments from the payment services, each with whose it probably is',
  query: paymentQuerySchema,
  responses: { 200: paymentListSchema },
});

const recordPayments = defineRoute({
  ...give,
  method: 'POST',
  path: '/console/gift-payments/record',
  summary: 'Record payments as gifts',
  body: recordPaymentsSchema,
  responses: { 200: paymentsDoneSchema },
});

const leavePaymentsOut = defineRoute({
  ...give,
  method: 'POST',
  path: '/console/gift-payments/leave-out',
  summary: 'Say that payments are not gifts, or that nothing more is to be done with them',
  body: leavePaymentsOutSchema,
  responses: { 200: paymentsDoneSchema },
});

const givePaymentsBack = defineRoute({
  ...give,
  method: 'POST',
  path: '/console/gift-payments/give-back',
  summary: 'Take out the gifts, or the parts of them, that went back to the donors',
  body: somePaymentsSchema,
  responses: { 200: paymentsDoneSchema },
});

const matchPayment = defineRoute({
  ...give,
  ...payment,
  method: 'POST',
  path: '/console/gift-payments/:paymentId/match',
  summary: 'Say which gift, recorded by hand, a payment is',
  body: matchPaymentSchema,
  responses: { 200: paymentRowSchema },
});

const bringPaymentBack = defineRoute({
  ...give,
  ...payment,
  method: 'POST',
  path: '/console/gift-payments/:paymentId/bring-back',
  summary: 'Put a payment that was left out back on the list to check',
  responses: { 200: paymentRowSchema },
});

const listDeposits = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/deposits',
  summary: 'List the payouts and paying-in that reached the bank, latest first',
  query: depositQuerySchema,
  responses: { 200: depositListSchema },
});

const getDeposit = defineRoute({
  ...read,
  ...deposit,
  method: 'GET',
  path: '/console/deposits/:depositId',
  summary: 'Read how a payout or a paying-in adds up',
  responses: { 200: depositSchema },
});

const listToPayIn = defineRoute({
  ...give,
  method: 'GET',
  path: '/console/gifts-to-pay-in',
  summary: 'List the gifts, such as cash and cheques, that have not reached the bank',
  query: toPayInQuerySchema,
  responses: { 200: toPayInSchema },
});

const payIn = defineRoute({
  ...give,
  method: 'POST',
  idempotent: true,
  path: '/console/deposits',
  summary: 'Say that gifts reached the bank together as one amount',
  body: paidInInputSchema,
  responses: { 201: depositSchema },
});

const undoPayIn = defineRoute({
  ...give,
  ...deposit,
  method: 'DELETE',
  path: '/console/deposits/:depositId',
  summary: 'Undo a paying-in that was made up by mistake',
  responses: { 204: null },
});

const listPromises = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/promised-gifts',
  summary: 'List regular gifts and pledges, each with what is missing',
  query: promiseQuerySchema,
  responses: { 200: promiseListSchema },
});

const createPromise = defineRoute({
  ...give,
  method: 'POST',
  idempotent: true,
  path: '/console/promised-gifts',
  summary: 'Record a regular gift or a pledge',
  body: promiseInputSchema,
  responses: { 201: promiseSchema },
});

const getPromise = defineRoute({
  ...read,
  ...promise,
  method: 'GET',
  path: '/console/promised-gifts/:promiseId',
  summary: 'Read a regular gift or a pledge with its days',
  responses: { 200: promiseSchema },
});

const updatePromise = defineRoute({
  ...give,
  ...promise,
  method: 'PUT',
  refusesStale: true,
  path: '/console/promised-gifts/:promiseId',
  summary: 'Change a regular gift or a pledge',
  body: promiseInputSchema,
  responses: { 200: promiseSchema },
});

const stopPromise = defineRoute({
  ...give,
  ...promise,
  method: 'POST',
  path: '/console/promised-gifts/:promiseId/stop',
  summary: 'Say that a regular gift or a pledge has stopped',
  body: stopPromiseSchema,
  responses: { 200: promiseSchema },
});

const resumePromise = defineRoute({
  ...give,
  ...promise,
  method: 'POST',
  path: '/console/promised-gifts/:promiseId/resume',
  summary: 'Start a stopped regular gift or pledge again',
  responses: { 200: promiseSchema },
});

const waivePromise = defineRoute({
  ...give,
  ...promise,
  method: 'POST',
  path: '/console/promised-gifts/:promiseId/waive',
  summary: 'Stop waiting for the payments that are missing',
  responses: { 200: promiseSchema },
});

const getPromiseHistory = defineRoute({
  ...read,
  ...promise,
  method: 'GET',
  path: '/console/promised-gifts/:promiseId/history',
  summary: 'Read the changes to a regular gift or a pledge, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const listLegacies = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/legacies',
  summary: 'List legacies by the day they are expected',
  query: legacyQuerySchema,
  responses: { 200: legacyListSchema },
});

const createLegacy = defineRoute({
  ...give,
  method: 'POST',
  idempotent: true,
  path: '/console/legacies',
  summary: 'Record a legacy',
  body: legacyInputSchema,
  responses: { 201: legacySchema },
});

const getLegacy = defineRoute({
  ...read,
  ...legacy,
  method: 'GET',
  path: '/console/legacies/:legacyId',
  summary: 'Read a legacy',
  responses: { 200: legacySchema },
});

const updateLegacy = defineRoute({
  ...give,
  ...legacy,
  method: 'PUT',
  refusesStale: true,
  path: '/console/legacies/:legacyId',
  summary: 'Change a legacy',
  body: legacyInputSchema,
  responses: { 200: legacySchema },
});

const getLegacyHistory = defineRoute({
  ...read,
  ...legacy,
  method: 'GET',
  path: '/console/legacies/:legacyId/history',
  summary: 'Read the changes to a legacy, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const listCampaigns = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fundraising-campaigns',
  outside: { carries: 'internal', tool: 'list_campaigns' },
  summary: 'List campaigns and appeals, each with its target and what it has raised',
  query: campaignQuerySchema,
  responses: { 200: campaignListSchema },
});

const createCampaign = defineRoute({
  ...plan,
  method: 'POST',
  idempotent: true,
  path: '/console/fundraising-campaigns',
  summary: 'Add a campaign or an appeal',
  body: campaignInputSchema,
  responses: { 201: campaignSchema },
});

const getCampaign = defineRoute({
  ...read,
  ...campaign,
  method: 'GET',
  path: '/console/fundraising-campaigns/:campaignId',
  summary: 'Read a campaign with what it raised each month',
  responses: { 200: campaignSchema },
});

const updateCampaign = defineRoute({
  ...plan,
  ...campaign,
  method: 'PUT',
  refusesStale: true,
  path: '/console/fundraising-campaigns/:campaignId',
  summary: 'Change a campaign',
  body: campaignInputSchema,
  responses: { 200: campaignSchema },
});

const closeCampaign = defineRoute({
  ...plan,
  ...campaign,
  method: 'POST',
  path: '/console/fundraising-campaigns/:campaignId/close',
  summary: 'Close a campaign, with what came of it',
  body: closeCampaignSchema,
  responses: { 200: campaignSchema },
});

const reopenCampaign = defineRoute({
  ...plan,
  ...campaign,
  method: 'POST',
  path: '/console/fundraising-campaigns/:campaignId/reopen',
  summary: 'Open a closed campaign again',
  responses: { 200: campaignSchema },
});

const getCampaignHistory = defineRoute({
  ...read,
  ...campaign,
  method: 'GET',
  path: '/console/fundraising-campaigns/:campaignId/history',
  summary: 'Read the changes to a campaign, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const listAsks = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fundraising-asks',
  summary: 'List what is being asked for, with totals by stage',
  query: askQuerySchema,
  responses: { 200: askListSchema },
});

const createAsk = defineRoute({
  ...plan,
  method: 'POST',
  idempotent: true,
  path: '/console/fundraising-asks',
  summary: 'Add an ask to the pipeline',
  body: askInputSchema,
  responses: { 201: askSchema },
});

const getAsk = defineRoute({
  ...read,
  ...ask,
  method: 'GET',
  path: '/console/fundraising-asks/:askId',
  summary: 'Read an ask',
  responses: { 200: askSchema },
});

const updateAsk = defineRoute({
  ...plan,
  ...ask,
  method: 'PUT',
  refusesStale: true,
  path: '/console/fundraising-asks/:askId',
  summary: 'Change an ask',
  body: askInputSchema,
  responses: { 200: askSchema },
});

const moveAsk = defineRoute({
  ...plan,
  ...ask,
  method: 'POST',
  refusesStale: true,
  path: '/console/fundraising-asks/:askId/move',
  summary: 'Move an ask to another stage',
  body: moveAskSchema,
  responses: { 200: askSchema },
});

const getAskHistory = defineRoute({
  ...read,
  ...ask,
  method: 'GET',
  path: '/console/fundraising-asks/:askId/history',
  summary: 'Read the changes to an ask, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const recordDeclaration = defineRoute({
  ...give,
  method: 'POST',
  idempotent: true,
  path: '/console/gift-aid-declarations',
  summary: 'Record a Gift Aid declaration',
  body: declarationInputSchema,
  responses: { 201: declarationSchema },
});

const updateDeclaration = defineRoute({
  ...give,
  ...declaration,
  method: 'PUT',
  refusesStale: true,
  path: '/console/gift-aid-declarations/:declarationId',
  summary: 'Change the name, address or confirmation on a declaration',
  body: declarationChangeSchema,
  responses: { 200: declarationSchema },
});

const endDeclaration = defineRoute({
  ...give,
  ...declaration,
  method: 'POST',
  path: '/console/gift-aid-declarations/:declarationId/end',
  summary: 'End a declaration from a day the donor chose',
  body: endDeclarationSchema,
  responses: { 200: declarationSchema },
});

const getGiftAid = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/gift-aid',
  summary: 'Read what can be claimed, what is held up and the claims made',
  responses: { 200: giftAidSchema },
});

const startClaim = defineRoute({
  ...claims,
  method: 'POST',
  idempotent: true,
  path: '/console/gift-aid-claims',
  summary: 'Make up a claim from every gift that is ready',
  body: claimInputSchema,
  responses: { 201: claimSchema },
});

const getClaim = defineRoute({
  ...read,
  ...claim,
  method: 'GET',
  path: '/console/gift-aid-claims/:claimId',
  summary: 'Read a claim and a page of the gifts on it',
  query: claimQuerySchema,
  responses: { 200: claimSchema },
});

const deleteClaim = defineRoute({
  ...claims,
  ...claim,
  method: 'DELETE',
  path: '/console/gift-aid-claims/:claimId',
  summary: 'Delete a claim that has not been sent',
  responses: { 204: null },
});

const removeClaimLine = defineRoute({
  ...claims,
  ...claimLine,
  method: 'DELETE',
  path: '/console/gift-aid-claims/:claimId/lines/:claimLineId',
  summary: 'Leave a gift off a claim that has not been sent',
  responses: { 200: claimSchema },
});

const getSmallDonations = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/small-donations',
  summary: 'Read what can be claimed on small cash and contactless donations, by tax year',
  responses: { 200: smallDonationsSchema },
});

const setClaimSmallDonations = defineRoute({
  ...claims,
  ...claim,
  method: 'PUT',
  refusesStale: true,
  path: '/console/gift-aid-claims/:claimId/small-donations',
  summary: 'Choose the tax years whose small donations go on a claim that has not been sent',
  body: claimSmallDonationsSchema,
  responses: { 200: claimSchema },
});

const downloadClaimSchedule = defineRoute({
  ...claims,
  ...claim,
  method: 'GET',
  path: '/console/gift-aid-claims/:claimId/schedule',
  summary: 'Read the schedule of a claim as HMRC asks for it, which is kept in the audit log',
  query: scheduleQuerySchema,
  responses: { 200: claimScheduleSchema },
});

const sendClaim = defineRoute({
  ...claims,
  ...claim,
  method: 'POST',
  path: '/console/gift-aid-claims/:claimId/sent',
  summary: 'Say that a claim was sent to HMRC',
  body: sentClaimSchema,
  responses: { 200: claimSchema },
});

const settleClaim = defineRoute({
  ...claims,
  ...claim,
  method: 'POST',
  path: '/console/gift-aid-claims/:claimId/settled',
  summary: 'Record what HMRC paid',
  body: settledClaimSchema,
  responses: { 200: claimSchema },
});

const stepClaimBack = defineRoute({
  ...claims,
  ...claim,
  method: 'POST',
  path: '/console/gift-aid-claims/:claimId/step-back',
  summary: 'Undo the last step of a claim marked by mistake',
  responses: { 200: claimSchema },
});

const getClaimHistory = defineRoute({
  ...read,
  ...claim,
  method: 'GET',
  path: '/console/gift-aid-claims/:claimId/history',
  summary: 'Read the changes to a claim, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const listThanks = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/supporter-thanks',
  summary: 'List the donors waiting to be thanked, longest wait first',
  query: thanksQuerySchema,
  responses: { 200: thanksListSchema },
});

const thankDonors = defineRoute({
  ...give,
  method: 'POST',
  idempotent: true,
  path: '/console/supporter-thanks',
  summary: 'Thank donors by email, by letter, or by noting it was done',
  body: thankInputSchema,
  responses: { 200: thankedSchema },
});

const listLetters = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/supporter-letters',
  summary: 'List the thank-yous sent, latest first',
  query: letterQuerySchema,
  responses: { 200: letterListSchema },
});

const getLetter = defineRoute({
  ...read,
  ...letter,
  method: 'GET',
  path: '/console/supporter-letters/:letterId',
  summary: 'Read a thank-you as it was sent',
  responses: { 200: letterSchema },
});

export const fundraisingRoutes = {
  getFundraisingOverview,
  getFundraisingSettings,
  setFundraisingSettings,
  getFundraisingChoices,
  listSupporters,
  getSupporter,
  listGifts,
  recordGift,
  getGift,
  updateGift,
  voidGift,
  getGiftHistory,
  checkGiftImport,
  importGifts,
  listGiftImports,
  takePaymentFile,
  listPaymentFiles,
  listPaymentSources,
  connectPaymentSource,
  getPaymentSource,
  updatePaymentSource,
  setPaymentSourceKey,
  endPaymentSource,
  readPaymentSource,
  getPaymentSourceHistory,
  listPayments,
  recordPayments,
  leavePaymentsOut,
  givePaymentsBack,
  matchPayment,
  bringPaymentBack,
  listDeposits,
  getDeposit,
  listToPayIn,
  payIn,
  undoPayIn,
  listPromises,
  createPromise,
  getPromise,
  updatePromise,
  stopPromise,
  resumePromise,
  waivePromise,
  getPromiseHistory,
  listLegacies,
  createLegacy,
  getLegacy,
  updateLegacy,
  getLegacyHistory,
  listCampaigns,
  createCampaign,
  getCampaign,
  updateCampaign,
  closeCampaign,
  reopenCampaign,
  getCampaignHistory,
  listAsks,
  createAsk,
  getAsk,
  updateAsk,
  moveAsk,
  getAskHistory,
  recordDeclaration,
  updateDeclaration,
  endDeclaration,
  getGiftAid,
  startClaim,
  getClaim,
  deleteClaim,
  removeClaimLine,
  getSmallDonations,
  setClaimSmallDonations,
  downloadClaimSchedule,
  sendClaim,
  settleClaim,
  stepClaimBack,
  getClaimHistory,
  listThanks,
  thankDonors,
  listLetters,
  getLetter,
  listAskTasks,
  addAskTask,
} as const;
