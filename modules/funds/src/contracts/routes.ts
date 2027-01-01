// SPDX-License-Identifier: AGPL-3.0-or-later
//
// funds' routes (ADR 0004): console only, over the whole tenant, each under
// one of the funds permissions. The acting member always comes from the
// session.
//
// - Members who view funds read every list, page and figure.
// - Members who set up funds make, change and close them, name the types,
//   set up periods and set budgets.
// - Members who look after uses choose which funds an award or a payment
//   draws on.
// - Members who ask for moves ask and withdraw their own. Members who
//   approve moves approve or reject, after signing in again.
// - Members who set up funds also charge them, and record what their
//   investments did. Members who choose funds for awards record what a
//   fund's donor said about one.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  budgetInputSchema,
  budgetParams,
  fundBudgetsSchema,
  periodBudgetsSchema,
} from './budgets.ts';
import {
  fundChoicesSchema,
  fundInputSchema,
  fundListSchema,
  fundMonthsSchema,
  fundQuerySchema,
  fundSchema,
  periodQuerySchema,
} from './funds.ts';
import {
  chargeRuleChangeSchema,
  chargeRuleInputSchema,
  chargeRuleListSchema,
  chargesTakenSchema,
  dueChargeListSchema,
  dueQuerySchema,
  fundChargeEndSchema,
  fundChargeInputSchema,
  fundChargesSchema,
  takeChargesSchema,
} from './charges.ts';
import { donorViewInputSchema, donorViewsSchema } from './donor-views.ts';
import { entryInputSchema, entryListSchema } from './held.ts';
import { accountsFiguresSchema, figureInputSchema } from './left.ts';
import {
  moveInputSchema,
  moveListSchema,
  approveMoveQuerySchema,
  moveQuerySchema,
  moveSchema,
  rejectMoveSchema,
} from './moves.ts';
import { fundsOverviewSchema } from './overview.ts';
import { periodInputSchema, periodListSchema, periodSchema } from './periods.ts';
import { fundSettingsInputSchema, savedFundSettingsSchema } from './settings.ts';
import { statementQuerySchema, statementSchema } from './statement.ts';
import { addFundTask, listFundTasks } from './tasks.ts';
import {
  fundUseListSchema,
  fundUseQuerySchema,
  useCheckSchema,
  useDetailSchema,
  useInputSchema,
  useListSchema,
  useQuerySchema,
} from './uses.ts';

const base = { audience: 'console', module: 'funds', scope: 'tenant' } as const;
const read = { ...base, permission: 'funds.records.read' } as const;
const manage = { ...base, permission: 'funds.funds.manage' } as const;
const uses = { ...base, permission: 'funds.uses.manage' } as const;
const ask = { ...base, permission: 'funds.moves.request' } as const;
const approve = { ...base, permission: 'funds.moves.approve', stepUp: true } as const;

const fund = { params: z.strictObject({ fundId: idSchema }) } as const;
const period = { params: z.strictObject({ periodId: idSchema }) } as const;
const award = { params: z.strictObject({ awardId: idSchema }) } as const;
const payment = { params: z.strictObject({ awardId: idSchema, paymentId: idSchema }) } as const;
const move = { params: z.strictObject({ moveId: idSchema }) } as const;

const getFundsOverview = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/funds-overview',
  summary: 'Read where the budgets stand and what needs doing',
  responses: { 200: fundsOverviewSchema },
});

const getFundSettings = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fund-settings',
  summary: "Read the organisation's types of fund",
  responses: { 200: savedFundSettingsSchema },
});

const setFundSettings = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/fund-settings',
  summary: "Change the organisation's types of fund",
  body: fundSettingsInputSchema,
  responses: { 200: savedFundSettingsSchema },
});

const listPeriods = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fund-periods',
  summary: 'List the periods budgets are set for, latest first',
  responses: { 200: periodListSchema },
});

const createPeriod = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/fund-periods',
  summary: 'Add a period',
  body: periodInputSchema,
  responses: { 201: periodSchema },
});

const updatePeriod = defineRoute({
  ...manage,
  ...period,
  method: 'PUT',
  refusesStale: true,
  path: '/console/fund-periods/:periodId',
  summary: "Change a period's name or dates",
  body: periodInputSchema,
  responses: { 200: periodSchema },
});

const closePeriod = defineRoute({
  ...manage,
  ...period,
  method: 'POST',
  path: '/console/fund-periods/:periodId/close',
  summary: 'Close a period, so its budgets stay as they are',
  responses: { 200: periodSchema },
});

const reopenPeriod = defineRoute({
  ...manage,
  ...period,
  method: 'POST',
  path: '/console/fund-periods/:periodId/reopen',
  summary: 'Open a closed period again',
  responses: { 200: periodSchema },
});

const getPeriodBudgets = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fund-budgets',
  summary: "Read every fund's budget in one period",
  query: periodQuerySchema,
  responses: { 200: periodBudgetsSchema },
});

const listFunds = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/funds',
  outside: { carries: 'internal', tool: 'list_funds' },
  summary:
    'List funds by name, each with what came in, its budget, what is spent and promised, and what is left',
  query: fundQuerySchema,
  responses: { 200: fundListSchema },
});

const getFundChoices = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fund-choices',
  summary: 'Read the types, programmes and currencies a fund can be set up with',
  responses: { 200: fundChoicesSchema },
});

const createFund = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/funds',
  summary: 'Add a fund',
  body: fundInputSchema,
  responses: { 201: fundSchema },
});

const getFund = defineRoute({
  ...read,
  ...fund,
  method: 'GET',
  path: '/console/funds/:fundId',
  summary: 'Read a fund, with its figures over its whole life',
  responses: { 200: fundSchema },
});

const updateFund = defineRoute({
  ...manage,
  ...fund,
  method: 'PUT',
  refusesStale: true,
  path: '/console/funds/:fundId',
  summary: 'Change a fund',
  body: fundInputSchema,
  responses: { 200: fundSchema },
});

const closeFund = defineRoute({
  ...manage,
  ...fund,
  method: 'POST',
  path: '/console/funds/:fundId/close',
  summary: 'Close a fund, so nothing new draws on it',
  responses: { 200: fundSchema },
});

const reopenFund = defineRoute({
  ...manage,
  ...fund,
  method: 'POST',
  path: '/console/funds/:fundId/reopen',
  summary: 'Open a closed fund again',
  responses: { 200: fundSchema },
});

const getFundHistory = defineRoute({
  ...read,
  ...fund,
  method: 'GET',
  path: '/console/funds/:fundId/history',
  summary: 'Read the changes to a fund, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

const getFundMonths = defineRoute({
  ...read,
  ...fund,
  method: 'GET',
  path: '/console/funds/:fundId/months',
  summary: 'Read what came in for a fund, what it spent and has promised, month by month',
  query: periodQuerySchema,
  responses: { 200: fundMonthsSchema },
});

const getFundBudgets = defineRoute({
  ...read,
  ...fund,
  method: 'GET',
  path: '/console/funds/:fundId/budgets',
  summary: "Read a fund's budget in each period, latest first",
  responses: { 200: fundBudgetsSchema },
});

const setFundBudget = defineRoute({
  ...manage,
  params: budgetParams,
  method: 'PUT',
  refusesStale: true,
  path: '/console/funds/:fundId/budgets/:periodId',
  summary: "Set a fund's budget for a period",
  body: budgetInputSchema,
  responses: { 200: fundBudgetsSchema },
});

const listAccountsFigures = defineRoute({
  ...read,
  ...fund,
  method: 'GET',
  path: '/console/funds/:fundId/accounts-figures',
  summary: 'List what the accounts said was in a fund, latest day first',
  responses: { 200: accountsFiguresSchema },
});

const addAccountsFigure = defineRoute({
  ...manage,
  ...fund,
  method: 'POST',
  path: '/console/funds/:fundId/accounts-figures',
  summary: 'Copy what the accounts say was in a fund at the end of a day',
  body: figureInputSchema,
  responses: { 200: accountsFiguresSchema },
});

const removeAccountsFigure = defineRoute({
  ...manage,
  params: z.strictObject({ fundId: idSchema, figureId: idSchema }),
  method: 'POST',
  path: '/console/funds/:fundId/accounts-figures/:figureId/remove',
  summary: 'Take out a figure that was copied wrongly',
  responses: { 200: accountsFiguresSchema },
});

const listFundEntries = defineRoute({
  ...read,
  ...fund,
  method: 'GET',
  path: '/console/funds/:fundId/entries',
  summary: 'List the charges, investment changes and moves of capital recorded on a fund',
  responses: { 200: entryListSchema },
});

const addFundEntry = defineRoute({
  ...manage,
  ...fund,
  method: 'POST',
  path: '/console/funds/:fundId/entries',
  summary: 'Record a charge, an investment change or a move of capital on a fund',
  body: entryInputSchema,
  responses: { 200: entryListSchema },
});

const removeFundEntry = defineRoute({
  ...manage,
  params: z.strictObject({ fundId: idSchema, entryId: idSchema }),
  method: 'POST',
  path: '/console/funds/:fundId/entries/:entryId/remove',
  summary: 'Take out an entry that was recorded wrongly',
  responses: { 200: entryListSchema },
});

const getFundStatement = defineRoute({
  ...read,
  ...fund,
  method: 'GET',
  path: '/console/funds/:fundId/statement',
  summary: "Read a donor's statement of a fund between two days",
  query: statementQuerySchema,
  responses: { 200: statementSchema },
});

const listFundCharges = defineRoute({
  ...read,
  ...fund,
  method: 'GET',
  path: '/console/funds/:fundId/charges',
  summary: 'List the charges a fund is under',
  responses: { 200: fundChargesSchema },
});

const startFundCharge = defineRoute({
  ...manage,
  ...fund,
  method: 'POST',
  path: '/console/funds/:fundId/charges',
  summary: 'Put a fund under a charge from a day',
  body: fundChargeInputSchema,
  responses: { 200: fundChargesSchema },
});

const endFundCharge = defineRoute({
  ...manage,
  params: z.strictObject({ fundId: idSchema, fundChargeId: idSchema }),
  method: 'POST',
  refusesStale: true,
  path: '/console/funds/:fundId/charges/:fundChargeId/end',
  summary: 'End a charge on a fund, or let it go on',
  body: fundChargeEndSchema,
  responses: { 200: fundChargesSchema },
});

const listChargeRules = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fund-charge-rules',
  summary: "List the organisation's charges for looking after a fund",
  responses: { 200: chargeRuleListSchema },
});

const createChargeRule = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/fund-charge-rules',
  summary: 'Add a charge for looking after a fund',
  body: chargeRuleInputSchema,
  responses: { 200: chargeRuleListSchema },
});

const changeChargeRule = defineRoute({
  ...manage,
  params: z.strictObject({ ruleId: idSchema }),
  method: 'PUT',
  refusesStale: true,
  path: '/console/fund-charge-rules/:ruleId',
  summary: 'Rename a charge, or archive it',
  body: chargeRuleChangeSchema,
  responses: { 200: chargeRuleListSchema },
});

const listDueCharges = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fund-charges-due',
  summary: 'List the charges that are due, each worked out and not taken yet',
  query: dueQuerySchema,
  responses: { 200: dueChargeListSchema },
});

const takeDueCharges = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/fund-charges-due',
  summary: 'Take charges that are due from their funds',
  body: takeChargesSchema,
  responses: { 200: chargesTakenSchema },
});

const listDonorViews = defineRoute({
  ...read,
  ...award,
  method: 'GET',
  path: '/console/award-funds/:awardId/donor-views',
  summary: 'List what donors said about an application or award',
  responses: { 200: donorViewsSchema },
});

const addDonorView = defineRoute({
  ...uses,
  ...award,
  method: 'POST',
  path: '/console/award-funds/:awardId/donor-views',
  summary: "Record what a fund's donor said about an application or award",
  body: donorViewInputSchema,
  responses: { 200: donorViewsSchema },
});

const removeDonorView = defineRoute({
  ...uses,
  params: z.strictObject({ awardId: idSchema, viewId: idSchema }),
  method: 'POST',
  path: '/console/award-funds/:awardId/donor-views/:viewId/remove',
  summary: 'Take out what was recorded wrongly of a donor',
  responses: { 200: donorViewsSchema },
});

const listFundUses = defineRoute({
  ...read,
  ...fund,
  method: 'GET',
  path: '/console/funds/:fundId/uses',
  summary: 'List what draws on a fund, largest first',
  query: fundUseQuerySchema,
  responses: { 200: fundUseListSchema },
});

const listAwardFunds = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/award-funds',
  summary: 'List awards and the funds each draws on, largest first',
  query: useQuerySchema,
  responses: { 200: useListSchema },
});

const getAwardFunds = defineRoute({
  ...read,
  ...award,
  method: 'GET',
  path: '/console/award-funds/:awardId',
  summary: 'Read the funds an award and each of its payments draw on',
  responses: { 200: useDetailSchema },
});

const checkAwardFunds = defineRoute({
  ...uses,
  ...award,
  method: 'POST',
  path: '/console/award-funds/:awardId/check',
  summary: 'Check a split against what each fund is limited to, without saving it',
  body: useInputSchema,
  responses: { 200: useCheckSchema },
});

const setAwardFunds = defineRoute({
  ...uses,
  ...award,
  method: 'PUT',
  refusesStale: true,
  path: '/console/award-funds/:awardId',
  summary: 'Choose the funds an award draws on',
  body: useInputSchema,
  responses: { 200: useDetailSchema },
});

const setPaymentFunds = defineRoute({
  ...uses,
  ...payment,
  method: 'PUT',
  refusesStale: true,
  path: '/console/award-funds/:awardId/payments/:paymentId',
  summary: "Give one payment funds of its own, or none to go back to its award's",
  body: useInputSchema,
  responses: { 200: useDetailSchema },
});

const listMoves = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/fund-moves',
  summary: 'List moves between budgets, newest first',
  query: moveQuerySchema,
  responses: { 200: moveListSchema },
});

const getMove = defineRoute({
  ...read,
  ...move,
  method: 'GET',
  path: '/console/fund-moves/:moveId',
  summary: 'Read a move between budgets',
  responses: { 200: moveSchema },
});

const requestMove = defineRoute({
  ...ask,
  method: 'POST',
  idempotent: true,
  path: '/console/fund-moves',
  summary: 'Ask to move money between two budgets',
  body: moveInputSchema,
  responses: { 201: moveSchema },
});

const approveMove = defineRoute({
  ...approve,
  ...move,
  method: 'POST',
  path: '/console/fund-moves/:moveId/approve',
  query: approveMoveQuerySchema,
  summary: 'Approve a move between budgets',
  responses: { 200: moveSchema },
});

const rejectMove = defineRoute({
  ...approve,
  ...move,
  method: 'POST',
  path: '/console/fund-moves/:moveId/reject',
  summary: 'Reject a move between budgets',
  body: rejectMoveSchema,
  responses: { 200: moveSchema },
});

const withdrawMove = defineRoute({
  ...ask,
  ...move,
  method: 'POST',
  path: '/console/fund-moves/:moveId/withdraw',
  summary: 'Withdraw a move you asked for',
  responses: { 200: moveSchema },
});

export const fundsRoutes = {
  getFundsOverview,
  getFundSettings,
  setFundSettings,
  listPeriods,
  createPeriod,
  updatePeriod,
  closePeriod,
  reopenPeriod,
  getPeriodBudgets,
  listFunds,
  getFundChoices,
  createFund,
  getFund,
  updateFund,
  closeFund,
  reopenFund,
  getFundHistory,
  getFundMonths,
  getFundBudgets,
  setFundBudget,
  listAccountsFigures,
  addAccountsFigure,
  removeAccountsFigure,
  listFundEntries,
  addFundEntry,
  removeFundEntry,
  getFundStatement,
  listFundCharges,
  startFundCharge,
  endFundCharge,
  listChargeRules,
  createChargeRule,
  changeChargeRule,
  listDueCharges,
  takeDueCharges,
  listDonorViews,
  addDonorView,
  removeDonorView,
  listFundUses,
  listAwardFunds,
  getAwardFunds,
  checkAwardFunds,
  setAwardFunds,
  setPaymentFunds,
  listMoves,
  getMove,
  requestMove,
  approveMove,
  rejectMove,
  withdrawMove,
  listFundTasks,
  addFundTask,
} as const;
