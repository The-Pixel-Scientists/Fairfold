// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A budget and a payment schedule as their forms hold them, and the requests
// they become. Amounts are held as CurrencyInput gives them: an amount, what was
// typed when it is not an amount, or null when the box is empty. A problem
// is named by the id of its box: `line-2-plannedMinor`, `payment-0-dueOn`.

import { ProblemError } from '@pixel-scientists/domain/api';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import { formatMoney, isCurrency } from '@pixel-scientists/domain/platform';

import {
  budgetInputSchema,
  financeMessages,
  paymentsInputSchema,
  variationInputSchema,
} from '../../contracts/index.ts';
import type {
  BudgetInput,
  BudgetLine,
  Payment,
  PaymentBasis,
  PaymentsInput,
  VariationInput,
  VariationKind,
} from '../../contracts/index.ts';
import { refuseUnless } from '../programme/problems.ts';

/** £2,500, or a dash for no amount; in the grant's own currency where it is not pounds (#144). */
export const pounds = (amountMinor: number | null, currency: string = 'GBP'): string =>
  amountMinor === null
    ? '–'
    : formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' });

/** "Q1 2027", or "2027" for the whole year. */
export const periodOf = ({ year, quarter }: { year: number; quarter: number | null }) =>
  quarter === null ? String(year) : `Q${String(quarter)} ${String(year)}`;

export interface LineDraft {
  key: string;
  category: string;
  year: string;
  /** '' for the whole year. */
  quarter: string;
  plannedMinor: unknown;
  contractedMinor: unknown;
  actualMinor: unknown;
}

export const LINE_BOXES = [
  'category',
  'year',
  'quarter',
  'plannedMinor',
  'contractedMinor',
  'actualMinor',
] as const;

export const lineBox = (index: number, box: string) => `line-${String(index)}-${box}`;

export const lineDraftsOf = (lines: readonly BudgetLine[], currency = 'GBP'): LineDraft[] =>
  lines.map((line) => ({
    key: line.id,
    category: line.category,
    year: String(line.year),
    quarter: line.quarter === null ? '' : String(line.quarter),
    plannedMinor: moneyOf(line.plannedMinor, currency),
    contractedMinor: moneyOf(line.contractedMinor, currency),
    actualMinor: moneyOf(line.actualMinor, currency),
  }));

/** `body.lines.2.plannedMinor` is the box for the third line's planned amount. */
export function lineBoxFor(field: string): string {
  const [, index, box = 'category'] = /^body\.lines\.(\d+)\.?(\w+)?/.exec(field) ?? [];
  return index === undefined ? 'add-line' : lineBox(Number(index), box);
}

function rankLine(field: string): number {
  const [, index = '0', box = ''] = /^body\.lines\.(\d+)\.(\w+)/.exec(field) ?? [];
  return Number(index) * 10 + Math.max(LINE_BOXES.indexOf(box as 'category'), 0);
}

/** What CurrencyInput holds for an amount in pence, or null for none. */
export const moneyOf = (amountMinor: number | null, currency: string = 'GBP') =>
  amountMinor === null
    ? null
    : { amountMinor, currency: isCurrency(currency) ? currency : ('GBP' as const) };

/** An amount box: pence, null when empty and `optional`, or a problem. */
function amountOf(
  value: unknown,
  field: string,
  optional: boolean,
  problems: FieldProblem[],
): number | null {
  if (typeof value === 'object' && value !== null && 'amountMinor' in value) {
    const { amountMinor } = value;
    if (typeof amountMinor === 'number') return amountMinor;
  }
  if ((value === null || value === '') && optional) return null;
  problems.push({ field, message: financeMessages.amount });
  return 0;
}

/** The request for a budget, or a refusal naming everything wrong with it. */
export function budgetBody(drafts: readonly LineDraft[]): BudgetInput {
  const problems: FieldProblem[] = [];
  const lines = drafts.map((draft, index) => {
    const at = (box: string) => `body.lines.${String(index)}.${box}`;
    const year = /^\d{4}$/.test(draft.year.trim()) ? Number(draft.year) : Number.NaN;
    if (Number.isNaN(year)) problems.push({ field: at('year'), message: financeMessages.year });
    return {
      category: draft.category,
      year: Number.isNaN(year) ? 0 : year,
      quarter: draft.quarter === '' ? null : Number(draft.quarter),
      plannedMinor: amountOf(draft.plannedMinor, at('plannedMinor'), false, problems) ?? 0,
      contractedMinor: amountOf(draft.contractedMinor, at('contractedMinor'), true, problems),
      actualMinor: amountOf(draft.actualMinor, at('actualMinor'), true, problems),
    };
  });
  const body = { lines };
  refuseUnless(budgetInputSchema, body, problems, rankLine);
  return body;
}

export interface PaymentDraft {
  key: string;
  /** The instalment this draft already is; a new one has none. */
  id?: string;
  /** With Payments, so it cannot change here. */
  sent?: boolean;
  dueOn: string | null;
  amountMinor: unknown;
  basis: PaymentBasis;
  condition: string;
  paidOn: string | null;
}

export const PAYMENT_BOXES = ['dueOn', 'amountMinor', 'basis', 'condition', 'paidOn'] as const;

export const paymentBox = (index: number, box: string) => `payment-${String(index)}-${box}`;

export const paymentDraftsOf = (payments: readonly Payment[], currency = 'GBP'): PaymentDraft[] =>
  payments.map((payment) => ({
    key: payment.id,
    id: payment.id,
    sent: payment.sent !== null,
    dueOn: payment.dueOn,
    amountMinor: moneyOf(payment.amountMinor, currency),
    basis: payment.basis,
    condition: payment.condition,
    paidOn: payment.paidOn,
  }));

/** `body.payments.1.condition` is the box for the second payment's condition. */
export function paymentBoxFor(field: string): string {
  const [, index, box = 'dueOn'] = /^body\.payments\.(\d+)\.?(\w+)?/.exec(field) ?? [];
  return index === undefined ? 'add-payment' : paymentBox(Number(index), box);
}

function rankPayment(field: string): number {
  const [, index = '0', box = ''] = /^body\.payments\.(\d+)\.(\w+)/.exec(field) ?? [];
  return Number(index) * 10 + Math.max(PAYMENT_BOXES.indexOf(box as 'dueOn'), 0);
}

/** The request for a payment schedule, or a refusal naming everything wrong with it. */
export function paymentsBody(drafts: readonly PaymentDraft[]): PaymentsInput {
  const problems: FieldProblem[] = [];
  const payments = drafts.map((draft, index) => {
    const at = (box: string) => `body.payments.${String(index)}.${box}`;
    if (draft.dueOn === null) problems.push({ field: at('dueOn'), message: financeMessages.dueOn });
    return {
      ...(draft.id === undefined ? {} : { id: draft.id }),
      dueOn: draft.dueOn ?? '',
      amountMinor: amountOf(draft.amountMinor, at('amountMinor'), false, problems) ?? 0,
      basis: draft.basis,
      condition: draft.basis === 'liability' ? '' : draft.condition,
      // Payments holds the paid date of a payment sent to it.
      paidOn: draft.sent === true ? null : draft.paidOn,
    };
  });
  const body = { payments };
  refuseUnless(paymentsInputSchema, body, problems, rankPayment);
  return body;
}

/** The boxes a variation adds above its instalments. */
export const VARIATION_BOXES = ['variation-reason', 'variation-award'] as const;

/** `body.reason` is the variation's reason box; the rest are its instalments' boxes. */
export function variationBoxFor(field: string): string {
  if (field === 'body.reason') return 'variation-reason';
  if (field === 'body.awardMinor') return 'variation-award';
  return paymentBoxFor(field);
}

function rankVariation(field: string): number {
  if (field === 'body.reason') return 0;
  if (field === 'body.awardMinor') return 1;
  return 10 + rankPayment(field);
}

/** The request for a variation, or a refusal naming everything wrong with it. */
export function variationBody(
  reason: string,
  award: unknown,
  drafts: readonly PaymentDraft[],
  kind: VariationKind = 'change',
): VariationInput {
  const problems: FieldProblem[] = [];
  let payments: PaymentsInput['payments'] = [];
  try {
    ({ payments } = paymentsBody(drafts));
  } catch (error) {
    if (!(error instanceof ProblemError)) throw error;
    problems.push(...error.errors);
  }
  const awardMinor = amountOf(award, 'body.awardMinor', false, problems) ?? 0;
  const body = { kind, reason, awardMinor, payments };
  refuseUnless(variationInputSchema, body, problems, rankVariation, [
    ...problems.map(({ field }) => field),
    ...(problems.some(({ field }) => field.startsWith('body.payments')) ? ['body.payments'] : []),
  ]);
  return body;
}
