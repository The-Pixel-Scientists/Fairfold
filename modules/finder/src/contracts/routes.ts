// SPDX-License-Identifier: AGPL-3.0-or-later
//
// finder's routes (ADR 0004, ADR 0087), all for staff over the whole tenant.
// The acting member always comes from the session.
// - Members who view bids read funders, funds, bids, kept answers and figures.
// - Members who manage bids change all of those, and ask for a sign-off.
// - Members who sign bids off do so, or turn one back. Whoever asked never may.
// - Members who set the tool up name its stages, questions and lists.
// Nothing here sends a bid to anybody.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes, fileViewSchema, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  answerInputSchema,
  answerListSchema,
  answerSchema,
  answerUpdateSchema,
  answersQuerySchema,
  materialQuerySchema,
  materialSchema,
} from './answers.ts';
import {
  bidFileInputSchema,
  bidInputSchema,
  bidListSchema,
  bidMoveSchema,
  bidNoteInputSchema,
  bidReportInputSchema,
  bidResultSchema,
  bidSchema,
  bidsQuerySchema,
  boardQuerySchema,
  boardSchema,
  budgetInputSchema,
  newQuestionsSchema,
  ownersSchema,
  questionUpdateSchema,
  signOffDecisionSchema,
} from './bids.ts';
import {
  contactInputSchema,
  contactSeatSchema,
  fitCheckInputSchema,
  fundInputSchema,
  fundListSchema,
  fundSchema,
  fundUpdateSchema,
  funderInputSchema,
  funderListSchema,
  funderNamesSchema,
  funderSchema,
  funderUpdateSchema,
  fundersQuerySchema,
  fundsQuerySchema,
  organisationBidsSchema,
  suggestionListSchema,
} from './funders.ts';
import { figuresQuerySchema, figuresSchema, finderTodoSchema, overviewSchema } from './overview.ts';
import {
  choiceInputSchema,
  choiceListSchema,
  choiceSchema,
  choiceUpdateSchema,
  fitQuestionInputSchema,
  fitQuestionListSchema,
  fitQuestionSchema,
  fitQuestionUpdateSchema,
  orderSchema,
  settingsInputSchema,
  settingsSchema,
  stageInputSchema,
  stageListSchema,
  stageSchema,
  stageUpdateSchema,
} from './setup.ts';
import { bidTaskRoutes } from './tasks.ts';

const base = { audience: 'console', module: 'finder', scope: 'tenant' } as const;
const read = { ...base, permission: 'finder.bids.read' } as const;
const manage = { ...base, permission: 'finder.bids.manage' } as const;
const sign = { ...base, permission: 'finder.bids.sign_off' } as const;
const settings = { ...base, permission: 'finder.settings.manage' } as const;

const at = '/console/bid-manager';
const funder = { params: z.strictObject({ funderId: idSchema }) } as const;
const contact = { params: z.strictObject({ funderId: idSchema, contactId: idSchema }) } as const;
const fund = { params: z.strictObject({ fundId: idSchema }) } as const;
const answer = { params: z.strictObject({ answerId: idSchema }) } as const;
const bid = { params: z.strictObject({ bidId: idSchema }) } as const;
const question = { params: z.strictObject({ bidId: idSchema, questionId: idSchema }) } as const;
const file = { params: z.strictObject({ bidId: idSchema, fileId: idSchema }) } as const;
const report = { params: z.strictObject({ bidId: idSchema, reportId: idSchema }) } as const;
const stage = { params: z.strictObject({ stageId: idSchema }) } as const;
const fitQuestion = { params: z.strictObject({ fitQuestionId: idSchema }) } as const;
const choiceItem = { params: z.strictObject({ choiceId: idSchema }) } as const;

const gone = { 204: null } as const;

export const getOverview = defineRoute({
  ...read,
  method: 'GET',
  path: at,
  summary: 'Read what needs doing and how bids stand',
  responses: { 200: overviewSchema },
});

export const getFinderTodo = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/todo`,
  summary: 'Read what needs doing',
  responses: { 200: finderTodoSchema },
});

export const setUp = defineRoute({
  ...settings,
  method: 'POST',
  path: `${at}/set-up`,
  summary: 'Start with the usual stages, fit questions and lists',
  responses: { 200: overviewSchema },
});

export const getFigures = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/figures`,
  summary: 'Read win rate and money won, year by year and broken down one way',
  query: figuresQuerySchema,
  responses: { 200: figuresSchema },
});

export const listFunders = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/funders`,
  summary: 'List the funders the organisation follows',
  query: fundersQuerySchema,
  responses: { 200: funderListSchema },
});

export const listFunderNames = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/funder-names`,
  summary: 'List funders and their funds by name, to choose from',
  responses: { 200: funderNamesSchema },
});

export const listSuggestions = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/suggestions`,
  summary: 'List funders that open data says pay for work like theirs',
  responses: { 200: suggestionListSchema },
});

export const addFunder = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: `${at}/funders`,
  summary: 'Add a funder',
  body: funderInputSchema,
  responses: { 201: funderSchema },
});

export const getFunder = defineRoute({
  ...read,
  ...funder,
  method: 'GET',
  path: `${at}/funders/:funderId`,
  summary: 'Read a funder, its people, its funds and every bid to it',
  responses: { 200: funderSchema },
});

export const getOrganisationBids = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/organisations/:organisationId`,
  params: z.strictObject({ organisationId: idSchema }),
  summary: 'Read the bids made to an organisation in the shared record',
  responses: { 200: organisationBidsSchema },
});

export const updateFunder = defineRoute({
  ...manage,
  ...funder,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/funders/:funderId`,
  summary: 'Change a funder',
  body: funderUpdateSchema,
  responses: { 200: funderSchema },
});

export const getFunderHistory = defineRoute({
  ...read,
  ...funder,
  method: 'GET',
  path: `${at}/funders/:funderId/history`,
  summary: 'Read who changed a funder and when',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const addContact = defineRoute({
  ...manage,
  ...funder,
  method: 'POST',
  idempotent: true,
  path: `${at}/funders/:funderId/contacts`,
  summary: 'Add somebody at a funder',
  body: contactInputSchema,
  responses: { 201: funderSchema },
});

export const updateContact = defineRoute({
  ...manage,
  ...contact,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/funders/:funderId/contacts/:contactId`,
  summary: 'Change what somebody at a funder does',
  body: contactSeatSchema,
  responses: { 200: funderSchema },
});

export const removeContact = defineRoute({
  ...manage,
  ...contact,
  method: 'DELETE',
  path: `${at}/funders/:funderId/contacts/:contactId`,
  summary: 'Take somebody off a funder',
  responses: gone,
});

export const listFunds = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/funds`,
  summary: 'List funds, soonest closing first',
  query: fundsQuerySchema,
  responses: { 200: fundListSchema },
});

export const addFund = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: `${at}/funds`,
  summary: 'Add a fund',
  body: fundInputSchema,
  responses: { 201: fundSchema },
});

export const getFund = defineRoute({
  ...read,
  ...fund,
  method: 'GET',
  path: `${at}/funds/:fundId`,
  summary: 'Read a fund, its fit checks and the bids to it',
  responses: { 200: fundSchema },
});

export const updateFund = defineRoute({
  ...manage,
  ...fund,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/funds/:fundId`,
  summary: 'Change a fund',
  body: fundUpdateSchema,
  responses: { 200: fundSchema },
});

export const getFundHistory = defineRoute({
  ...read,
  ...fund,
  method: 'GET',
  path: `${at}/funds/:fundId/history`,
  summary: 'Read who changed a fund and when',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const checkFit = defineRoute({
  ...manage,
  ...fund,
  method: 'POST',
  idempotent: true,
  path: `${at}/funds/:fundId/fit-checks`,
  summary: 'Record a fit check and what was decided',
  body: fitCheckInputSchema,
  responses: { 201: fundSchema },
});

export const listAnswers = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/answers`,
  summary: 'List the answers kept to use again',
  query: answersQuerySchema,
  responses: { 200: answerListSchema },
});

export const addAnswer = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: `${at}/answers`,
  summary: 'Keep an answer to use again',
  body: answerInputSchema,
  responses: { 201: answerSchema },
});

export const getAnswer = defineRoute({
  ...read,
  ...answer,
  method: 'GET',
  path: `${at}/answers/:answerId`,
  summary: 'Read a kept answer, its versions and where it was used',
  responses: { 200: answerSchema },
});

export const updateAnswer = defineRoute({
  ...manage,
  ...answer,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/answers/:answerId`,
  summary: 'Change a kept answer, adding a version when it says something new',
  body: answerUpdateSchema,
  responses: { 200: answerSchema },
});

export const findMaterial = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/material`,
  summary: 'Find something to start an answer from',
  query: materialQuerySchema,
  responses: { 200: materialSchema },
});

export const listBids = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/bids`,
  summary: 'List bids',
  query: bidsQuerySchema,
  responses: { 200: bidListSchema },
});

export const getBoard = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/board`,
  summary: 'Read open bids by stage',
  query: boardQuerySchema,
  responses: { 200: boardSchema },
});

export const listBidOwners = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/owners`,
  summary: 'List the members a bid can be given to',
  responses: { 200: ownersSchema },
});

export const addBid = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: `${at}/bids`,
  summary: 'Start a bid',
  body: bidInputSchema,
  responses: { 201: bidSchema },
});

export const getBid = defineRoute({
  ...read,
  ...bid,
  method: 'GET',
  path: `${at}/bids/:bidId`,
  summary: 'Read a bid',
  responses: { 200: bidSchema },
});

export const updateBid = defineRoute({
  ...manage,
  ...bid,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/bids/:bidId`,
  summary: 'Change a bid',
  body: bidInputSchema,
  responses: { 200: bidSchema },
});

export const moveBid = defineRoute({
  ...manage,
  ...bid,
  method: 'POST',
  refusesStale: true,
  path: `${at}/bids/:bidId/move`,
  summary: 'Move a bid to another stage',
  body: bidMoveSchema,
  responses: { 200: bidSchema },
});

export const setBidResult = defineRoute({
  ...manage,
  ...bid,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/bids/:bidId/result`,
  summary: 'Change how a bid went',
  body: bidResultSchema,
  responses: { 200: bidSchema },
});

export const getBidHistory = defineRoute({
  ...read,
  ...bid,
  method: 'GET',
  path: `${at}/bids/:bidId/history`,
  summary: 'Read who changed a bid and when',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const addBidQuestions = defineRoute({
  ...manage,
  ...bid,
  method: 'POST',
  idempotent: true,
  path: `${at}/bids/:bidId/questions`,
  summary: 'Add the questions a funder asks',
  body: newQuestionsSchema,
  responses: { 201: bidSchema },
});

export const updateBidQuestion = defineRoute({
  ...manage,
  ...question,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/bids/:bidId/questions/:questionId`,
  summary: 'Change a question or its answer',
  body: questionUpdateSchema,
  responses: { 200: bidSchema },
});

export const removeBidQuestion = defineRoute({
  ...manage,
  ...question,
  method: 'DELETE',
  path: `${at}/bids/:bidId/questions/:questionId`,
  summary: 'Remove a question and its answer',
  responses: gone,
});

export const orderBidQuestions = defineRoute({
  ...manage,
  ...bid,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/bids/:bidId/question-order`,
  summary: "Put a bid's questions in order",
  body: orderSchema,
  responses: { 200: bidSchema },
});

export const setBudget = defineRoute({
  ...manage,
  ...bid,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/bids/:bidId/budget`,
  summary: "Set a bid's budget",
  body: budgetInputSchema,
  responses: { 200: bidSchema },
});

export const askSignOff = defineRoute({
  ...manage,
  ...bid,
  method: 'POST',
  path: `${at}/bids/:bidId/sign-off`,
  summary: 'Ask for a bid to be signed off as it stands',
  responses: { 200: bidSchema },
});

export const decideSignOff = defineRoute({
  ...sign,
  ...bid,
  method: 'POST',
  path: `${at}/bids/:bidId/sign-off/decision`,
  summary: 'Sign a bid off, or turn it back with a reason',
  body: signOffDecisionSchema,
  responses: { 200: bidSchema },
});

export const withdrawSignOff = defineRoute({
  ...manage,
  ...bid,
  method: 'POST',
  path: `${at}/bids/:bidId/sign-off/withdraw`,
  summary: 'Take back a request to sign a bid off',
  responses: { 200: bidSchema },
});

export const addBidNote = defineRoute({
  ...manage,
  ...bid,
  method: 'POST',
  idempotent: true,
  path: `${at}/bids/:bidId/notes`,
  summary: 'Add a note to a bid',
  body: bidNoteInputSchema,
  responses: { 201: bidSchema },
});

export const uploadBidFile = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: `${at}/files`,
  summary: 'Upload a file for a bid, scanned before it is stored',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: fileViewSchema },
});

export const addBidFile = defineRoute({
  ...manage,
  ...bid,
  method: 'POST',
  idempotent: true,
  path: `${at}/bids/:bidId/files`,
  summary: 'Keep an uploaded file with a bid',
  body: bidFileInputSchema,
  responses: { 201: bidSchema },
});

export const removeBidFile = defineRoute({
  ...manage,
  ...file,
  method: 'DELETE',
  path: `${at}/bids/:bidId/files/:fileId`,
  summary: 'Take a file off a bid',
  responses: gone,
});

export const downloadBidFile = defineRoute({
  ...read,
  ...file,
  method: 'GET',
  path: `${at}/bids/:bidId/files/:fileId/download`,
  summary: 'Download a file kept with a bid',
  responses: { 200: { raw: fileTypes } },
});

export const addBidReport = defineRoute({
  ...manage,
  ...bid,
  method: 'POST',
  idempotent: true,
  path: `${at}/bids/:bidId/reports`,
  summary: 'Add a report a funder wants',
  body: bidReportInputSchema,
  responses: { 201: bidSchema },
});

export const updateBidReport = defineRoute({
  ...manage,
  ...report,
  method: 'PUT',
  path: `${at}/bids/:bidId/reports/:reportId`,
  summary: 'Change a report, or say it was sent',
  refusesStale: true,
  body: bidReportInputSchema,
  responses: { 200: bidSchema },
});

export const removeBidReport = defineRoute({
  ...manage,
  ...report,
  method: 'DELETE',
  path: `${at}/bids/:bidId/reports/:reportId`,
  summary: 'Remove a report',
  responses: gone,
});

export const getSettings = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/settings`,
  summary: 'Read how the organisation works with bids',
  responses: { 200: settingsSchema },
});

export const updateSettings = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/settings`,
  summary: 'Change how the organisation works with bids',
  body: settingsInputSchema,
  responses: { 200: settingsSchema },
});

export const listStages = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/stages`,
  summary: 'List the stages a bid moves through',
  responses: { 200: stageListSchema },
});

export const addStage = defineRoute({
  ...settings,
  method: 'POST',
  idempotent: true,
  path: `${at}/stages`,
  summary: 'Add a stage',
  body: stageInputSchema,
  responses: { 201: stageSchema },
});

export const orderStages = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/stage-order`,
  summary: 'Put the stages in order',
  body: orderSchema,
  responses: { 200: stageListSchema },
});

export const updateStage = defineRoute({
  ...settings,
  ...stage,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/stages/:stageId`,
  summary: 'Change a stage, or stop using it',
  body: stageUpdateSchema,
  responses: { 200: stageSchema },
});

export const listFitQuestions = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/fit-questions`,
  summary: 'List the questions of the fit check',
  responses: { 200: fitQuestionListSchema },
});

export const addFitQuestion = defineRoute({
  ...settings,
  method: 'POST',
  idempotent: true,
  path: `${at}/fit-questions`,
  summary: 'Add a fit question',
  body: fitQuestionInputSchema,
  responses: { 201: fitQuestionSchema },
});

export const orderFitQuestions = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/fit-question-order`,
  summary: 'Put the fit questions in order',
  body: orderSchema,
  responses: { 200: fitQuestionListSchema },
});

export const updateFitQuestion = defineRoute({
  ...settings,
  ...fitQuestion,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/fit-questions/:fitQuestionId`,
  summary: 'Change a fit question, or stop asking it',
  body: fitQuestionUpdateSchema,
  responses: { 200: fitQuestionSchema },
});

export const listChoices = defineRoute({
  ...read,
  method: 'GET',
  path: `${at}/choices`,
  summary: "List the organisation's own answer topics, result reasons and budget headings",
  responses: { 200: choiceListSchema },
});

export const addChoice = defineRoute({
  ...settings,
  method: 'POST',
  idempotent: true,
  path: `${at}/choices`,
  summary: "Add to one of the organisation's lists",
  body: choiceInputSchema,
  responses: { 201: choiceSchema },
});

export const updateChoice = defineRoute({
  ...settings,
  ...choiceItem,
  method: 'PUT',
  refusesStale: true,
  path: `${at}/choices/:choiceId`,
  summary: 'Rename a choice, or stop offering it',
  body: choiceUpdateSchema,
  responses: { 200: choiceSchema },
});

export const finderRoutes = {
  getOverview,
  getFinderTodo,
  setUp,
  getFigures,
  listFunders,
  listFunderNames,
  listSuggestions,
  addFunder,
  getFunder,
  getOrganisationBids,
  updateFunder,
  getFunderHistory,
  addContact,
  updateContact,
  removeContact,
  listFunds,
  addFund,
  getFund,
  updateFund,
  getFundHistory,
  checkFit,
  listAnswers,
  addAnswer,
  getAnswer,
  updateAnswer,
  findMaterial,
  listBids,
  getBoard,
  listBidOwners,
  addBid,
  getBid,
  updateBid,
  moveBid,
  setBidResult,
  getBidHistory,
  addBidQuestions,
  updateBidQuestion,
  removeBidQuestion,
  orderBidQuestions,
  setBudget,
  askSignOff,
  decideSignOff,
  withdrawSignOff,
  addBidNote,
  uploadBidFile,
  addBidFile,
  removeBidFile,
  downloadBidFile,
  addBidReport,
  updateBidReport,
  removeBidReport,
  getSettings,
  updateSettings,
  listStages,
  addStage,
  orderStages,
  updateStage,
  listFitQuestions,
  addFitQuestion,
  orderFitQuestions,
  updateFitQuestion,
  listChoices,
  addChoice,
  updateChoice,
  ...bidTaskRoutes,
} as const;
