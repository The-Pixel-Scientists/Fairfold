// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API and asks of it. Defined once, here, so
// useLoad reads again only when the page asks it to.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { keepingOthers } from '@pixel-scientists/ui/tool';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import {
  fundQuerySchema,
  fundSettingsSchema,
  fundsRoutes as routes,
  moveQuerySchema,
  useQuerySchema,
} from '../contracts/index.ts';
import type {
  BudgetInput,
  ChargeRuleChange,
  ChargeRuleInput,
  DonorViewInput,
  EntryInput,
  FigureInput,
  FundChargeEnd,
  FundChargeInput,
  FundInput,
  FundSettingsInput,
  MoveInput,
  PeriodInput,
  SavedFundSettings,
  TakeCharges,
  UseInput,
} from '../contracts/index.ts';

/** The address's search as a query, or none where someone edited it into something else. */
function queryFrom<T>(
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  search: string,
): T | Record<string, never> {
  const parsed = schema.safeParse(Object.fromEntries(new URLSearchParams(search)));
  return parsed.success ? parsed.data : {};
}

export const loadPeriods = () => call(routes.listPeriods, {});
export const loadSettings = () => call(routes.getFundSettings, {});
export const loadChoices = () => call(routes.getFundChoices, {});

export async function loadLanding(search: string) {
  const [overview, list, { periods }, settings] = await Promise.all([
    call(routes.getFundsOverview, {}),
    call(routes.listFunds, { query: queryFrom(fundQuerySchema, search) }),
    loadPeriods(),
    loadSettings(),
  ]);
  return { overview, list, periods, types: settings.types };
}

export const loadOneFund = (fundId: string) => call(routes.getFund, { params: { fundId } });

export async function loadFund(fundId: string) {
  const [fund, budgets, { warnDays }] = await Promise.all([
    loadOneFund(fundId),
    call(routes.getFundBudgets, { params: { fundId } }),
    loadSettings(),
  ]);
  return { fund, budgets, warnDays };
}

export const loadFundMonths = (key: string) => {
  const [fundId = '', period = ''] = key.split('/');
  return call(routes.getFundMonths, {
    params: { fundId },
    query: period === '' ? {} : { period },
  });
};
export const loadFundUses = (key: string) => {
  const [fundId = '', page = '1'] = key.split('/');
  return call(routes.listFundUses, { params: { fundId }, query: { page: Number(page) } });
};
export const loadFundHistory = (fundId: string, query: RecordHistoryQuery) =>
  call(routes.getFundHistory, { params: { fundId }, query });

export async function loadFundForm(fundId: string) {
  const [choices, fund] = await Promise.all([
    loadChoices(),
    fundId === '' ? null : loadOneFund(fundId),
  ]);
  return { choices, fund };
}
export const saveFund = (fundId: string | null, body: FundInput, options: OpenedAt) =>
  fundId === null
    ? call(routes.createFund, { body })
    : call(routes.updateFund, { params: { fundId }, body }, options);
export const closeFund = (fundId: string) => call(routes.closeFund, { params: { fundId } });
export const reopenFund = (fundId: string) => call(routes.reopenFund, { params: { fundId } });

export const setBudget = (fundId: string, periodId: string, body: BudgetInput, options: OpenedAt) =>
  call(routes.setFundBudget, { params: { fundId, periodId }, body }, options);

export const loadFigures = (fundId: string) =>
  call(routes.listAccountsFigures, { params: { fundId } });
export const addFigure = (fundId: string, body: FigureInput) =>
  call(routes.addAccountsFigure, { params: { fundId }, body });
export const removeFigure = (fundId: string, figureId: string) =>
  call(routes.removeAccountsFigure, { params: { fundId, figureId } });

export const loadEntries = (fundId: string) => call(routes.listFundEntries, { params: { fundId } });
export const addEntry = (fundId: string, body: EntryInput) =>
  call(routes.addFundEntry, { params: { fundId }, body });
export const removeEntry = (fundId: string, entryId: string) =>
  call(routes.removeFundEntry, { params: { fundId, entryId } });

/** A donor's statement, by `fundId/from/to`, both days in it. */
export const loadStatement = (key: string) => {
  const [fundId = '', from = '', to = ''] = key.split('/');
  return call(routes.getFundStatement, { params: { fundId }, query: { from, to } });
};

export const loadFundCharges = (fundId: string) =>
  call(routes.listFundCharges, { params: { fundId } });
export const startFundCharge = (fundId: string, body: FundChargeInput) =>
  call(routes.startFundCharge, { params: { fundId }, body });
export const endFundCharge = (
  fundId: string,
  fundChargeId: string,
  body: FundChargeEnd,
  options: OpenedAt,
) => call(routes.endFundCharge, { params: { fundId, fundChargeId }, body }, options);

export const loadChargeRules = () => call(routes.listChargeRules, {});
export const createChargeRule = (body: ChargeRuleInput) => call(routes.createChargeRule, { body });
export const changeChargeRule = (ruleId: string, body: ChargeRuleChange, options: OpenedAt) =>
  call(routes.changeChargeRule, { params: { ruleId }, body }, options);

/** What is due on one fund, or on every fund when `fundId` is empty. */
export const loadDueCharges = (fundId: string) =>
  call(routes.listDueCharges, { query: fundId === '' ? {} : { fund: fundId } });
export const takeDueCharges = (body: TakeCharges) => call(routes.takeDueCharges, { body });

export const loadDonorViews = (awardId: string) =>
  call(routes.listDonorViews, { params: { awardId } });
export const addDonorView = (awardId: string, body: DonorViewInput) =>
  call(routes.addDonorView, { params: { awardId }, body });
export const removeDonorView = (awardId: string, viewId: string) =>
  call(routes.removeDonorView, { params: { awardId, viewId } });

export async function loadBudgets(period: string) {
  const [budgets, { periods }] = await Promise.all([
    call(routes.getPeriodBudgets, { query: period === '' ? {} : { period } }),
    loadPeriods(),
  ]);
  return { ...budgets, periods };
}

export const savePeriod = (periodId: string | null, body: PeriodInput, options: OpenedAt) =>
  periodId === null
    ? call(routes.createPeriod, { body })
    : call(routes.updatePeriod, { params: { periodId }, body }, options);
export const closePeriod = (periodId: string) => call(routes.closePeriod, { params: { periodId } });
export const reopenPeriod = (periodId: string) =>
  call(routes.reopenPeriod, { params: { periodId } });

export async function loadFundSettings() {
  const [settings, { periods }, funds] = await Promise.all([
    loadSettings(),
    loadPeriods(),
    loadOpenFunds(),
  ]);
  return { settings, periods, funds };
}
/** Changes the parts given, and keeps what a colleague has changed since `settings` was read. */
export const saveSettings = keepingOthers<SavedFundSettings, FundSettingsInput>({
  load: loadSettings,
  input: (settings) => fundSettingsSchema.parse(settings),
  send: (body, options) => call(routes.setFundSettings, { body }, options),
});

export const loadAwards = (search: string) =>
  call(routes.listAwardFunds, { query: queryFrom(useQuerySchema, search) });
export const loadAward = (awardId: string) => call(routes.getAwardFunds, { params: { awardId } });
/** An award or a project, or null until Fund Accounting knows of it. */
export async function findAward(awardId: string) {
  const { total } = await call(routes.listAwardFunds, { query: { use: awardId, show: 'all' } });
  return total === 0 ? null : loadAward(awardId);
}
export const checkAward = (awardId: string, body: UseInput) =>
  call(routes.checkAwardFunds, { params: { awardId }, body });
export const saveAward = (awardId: string, body: UseInput, options: OpenedAt) =>
  call(routes.setAwardFunds, { params: { awardId }, body }, options);
export const savePayment = (
  awardId: string,
  paymentId: string,
  body: UseInput,
  options: OpenedAt,
) => call(routes.setPaymentFunds, { params: { awardId, paymentId }, body }, options);

/** The most funds a list to choose from offers, a page of the list at a time. */
const MOST_CHOICES = 1000;

/** Every open fund by name, to choose from. */
export async function loadOpenFunds() {
  const first = await call(routes.listFunds, { query: { show: 'open' } });
  const last = Math.ceil(Math.min(first.total, MOST_CHOICES) / first.pageSize);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, last - 1) }, (_, index) =>
      call(routes.listFunds, { query: { show: 'open', page: index + 2 } }),
    ),
  );
  return [first, ...rest].flatMap((page) => page.funds);
}

export const loadMoves = (search: string) =>
  call(routes.listMoves, { query: queryFrom(moveQuerySchema, search) });
export const loadMove = (moveId: string) => call(routes.getMove, { params: { moveId } });
export async function loadMoveForm() {
  const [funds, { periods }] = await Promise.all([loadOpenFunds(), loadPeriods()]);
  return { funds, periods };
}
export const requestMove = (body: MoveInput) => call(routes.requestMove, { body });
export const approveMove = (moveId: string, confirmed: boolean) =>
  call(routes.approveMove, { params: { moveId }, query: confirmed ? { confirmed: 'yes' } : {} });
export const rejectMove = (
  moveId: string,
  body: Parameters<typeof call<typeof routes.rejectMove>>[1]['body'],
) => call(routes.rejectMove, { params: { moveId }, body });
export const withdrawMove = (moveId: string) => call(routes.withdrawMove, { params: { moveId } });
