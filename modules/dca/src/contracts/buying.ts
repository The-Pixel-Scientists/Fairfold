// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Buying: what a project needs, the quotes that came in, and the one
// chosen. The organisation's rules say how many quotes an amount needs and
// whether someone else approves it. A purchase that falls short of them is
// a warning and never a block: whoever asks says why, and whoever approves
// sees both. Whoever asked can never approve their own.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { defineWorkflow, rejectionReasons } from '@pixel-scientists/domain/workflow';
import { z } from 'zod';

import { dcaMessages, says } from './messages.ts';
import { documentSchema, keyedSchema, namedPartySchema } from './projects.ts';
import {
  amount,
  choice,
  dateSchema,
  day,
  inOrder,
  keyOf,
  line,
  pageSchema,
  paragraphs,
  searchSchema,
  timestampSchema,
} from './schemas.ts';
import { buyingRuleSchema, ruleFor, type BuyingRule } from './settings.ts';

export const PURCHASE_WORKFLOW = 'dca.purchase';
export const PURCHASE_STEP = 'approve_purchase';
export const PURCHASES_PAGE_SIZE = 25;
export const MAX_QUOTES = 50;

export const purchaseWorkflow = defineWorkflow({
  key: PURCHASE_WORKFLOW,
  version: 1,
  sensitiveRead: false,
  states: [
    { id: 'requested', label: 'Waiting for approval' },
    { id: 'approved', label: 'Approved', terminal: true },
  ],
  initial: 'requested',
  transitions: [
    {
      from: 'requested',
      to: 'approved',
      label: 'Approve purchase',
      permission: 'dca.purchases.approve',
      approval: PURCHASE_STEP,
    },
  ],
  approvalSteps: [
    {
      id: PURCHASE_STEP,
      label: 'Approve a supplier for a purchase',
      approveLabel: 'Approve purchase',
      rejectLabel: 'Reject purchase',
      permission: 'dca.purchases.approve',
      approvers: 1,
      movesMoney: true,
    },
  ],
});

export const dcaWorkflows = [purchaseWorkflow] as const;

/** What a check can find in a purchase. */
export const purchaseWarnings = [
  'few_quotes',
  'not_cheapest',
  'expired',
  'over_estimate',
  'supplier_total',
] as const;

export type PurchaseWarning = (typeof purchaseWarnings)[number];

export const purchaseWarningLabels: Readonly<Record<PurchaseWarning, string>> = {
  few_quotes: 'There are fewer quotes than your buying rules ask for at this amount.',
  not_cheapest: 'Another supplier quoted less.',
  expired: 'The last day this quote holds has passed.',
  over_estimate: 'It costs more than was expected.',
  supplier_total:
    'Your buying rules ask for more once this is added to what else this supplier has had in the last 12 months without approval.',
};

/** The parts of a quote the checks read. */
export interface QuoteFacts {
  readonly id: string;
  readonly amountMinor: number;
  readonly validUntil: string | null;
}

/** What someone should know before this quote is accepted. */
export function purchaseProblems(
  quotes: readonly QuoteFacts[],
  chosen: QuoteFacts,
  rule: Pick<BuyingRule, 'quotes' | 'approval'>,
  estimateMinor: number,
  today: string,
  /** The rule for this with what else the supplier has had without approval (#1109). */
  inTotal: Pick<BuyingRule, 'quotes' | 'approval'> = rule,
): PurchaseWarning[] {
  const found: PurchaseWarning[] = [];
  if (quotes.length < rule.quotes) found.push('few_quotes');
  if (quotes.some((quote) => quote.amountMinor < chosen.amountMinor)) found.push('not_cheapest');
  if (chosen.validUntil !== null && chosen.validUntil < today) found.push('expired');
  if (chosen.amountMinor > estimateMinor) found.push('over_estimate');
  const moreQuotes = quotes.length >= rule.quotes && quotes.length < inTotal.quotes;
  if (moreQuotes || (inTotal.approval && !rule.approval)) found.push('supplier_total');
  return found;
}

/**
 * Where a purchase has got to. `quoting` still needs quotes, `ready` has all
 * that its rule asks for, `waiting` is with an approver, `approved` has a
 * supplier, `contracted` has a contract and `cancelled` is not wanted.
 */
export const purchaseStates = [
  'quoting',
  'ready',
  'waiting',
  'approved',
  'contracted',
  'cancelled',
] as const;

export type PurchaseState = (typeof purchaseStates)[number];

export const purchaseStateLabels: Readonly<Record<PurchaseState, string>> = {
  quoting: 'Getting quotes',
  ready: 'Ready to choose',
  waiting: 'Waiting for approval',
  approved: 'Supplier approved',
  contracted: 'Under contract',
  cancelled: 'Cancelled',
};

export function purchaseState(facts: {
  readonly cancelled: boolean;
  readonly contracted: boolean;
  readonly approval: 'requested' | 'applied' | null;
  readonly quotes: number;
  readonly wanted: number;
}): PurchaseState {
  if (facts.cancelled) return 'cancelled';
  if (facts.contracted) return 'contracted';
  if (facts.approval === 'requested') return 'waiting';
  if (facts.approval === 'applied') return 'approved';
  return facts.quotes >= Math.max(1, facts.wanted) ? 'ready' : 'quoting';
}

export { ruleFor };

const purchaseFields = {
  title: line(200, dcaMessages.purchaseTitle),
  need: paragraphs(4000),
  categoryKey: keyOf(dcaMessages.category),
  estimateMinor: amount(dcaMessages.estimate),
  neededBy: day(dcaMessages.neededBy).nullable(),
};

export const purchaseInputSchema = z.strictObject({ projectId: idSchema, ...purchaseFields });

export type PurchaseInput = z.infer<typeof purchaseInputSchema>;

export const purchaseChangeSchema = z.strictObject(purchaseFields);

export type PurchaseChange = z.infer<typeof purchaseChangeSchema>;

export const cancelPurchaseSchema = z.strictObject({
  reason: paragraphs(1000).refine((value) => value !== '', says(dcaMessages.cancelReason)),
});

export const quoteInputSchema = z
  .strictObject({
    supplierId: idSchema,
    amountMinor: amount(dcaMessages.amount),
    receivedOn: day(dcaMessages.quoteDate),
    validUntil: day(dcaMessages.quoteUntil).nullable(),
    note: paragraphs(2000),
  })
  .refine(({ receivedOn, validUntil }) => inOrder(receivedOn, validUntil), {
    ...says(dcaMessages.quoteUntil),
    path: ['validUntil'],
  });

export type QuoteInput = z.infer<typeof quoteInputSchema>;

export const approvalInputSchema = z.strictObject({
  quoteId: idSchema,
  /** Why this supplier, in every case: what an approver reads first. */
  reason: paragraphs(2000).refine((value) => value !== '', says(dcaMessages.approvalReason)),
});

export type ApprovalInput = z.infer<typeof approvalInputSchema>;

export const rejectPurchaseSchema = z.strictObject({
  reasonCode: choice(rejectionReasons, dcaMessages.rejection),
});

const projectOf = z.object({
  id: idSchema,
  reference: z.string(),
  name: z.string(),
  closed: z.boolean(),
});

export const purchaseRowSchema = z.object({
  id: idSchema,
  project: projectOf,
  title: z.string(),
  category: keyedSchema,
  currency: currencySchema,
  estimateMinor: z.int(),
  neededBy: dateSchema.nullable(),
  state: z.enum(purchaseStates),
  quotes: z.int(),
  quotesWanted: z.int(),
  /** The supplier chosen or put forward, and their amount. */
  supplier: namedPartySchema.nullable(),
  amountMinor: z.int().nullable(),
  createdAt: timestampSchema,
});

export type PurchaseRow = z.infer<typeof purchaseRowSchema>;

export const quoteSchema = z.object({
  id: idSchema,
  supplier: namedPartySchema,
  amountMinor: z.int(),
  receivedOn: dateSchema,
  validUntil: dateSchema.nullable(),
  note: z.string(),
  /** What the checks would find were this one put forward today. */
  warnings: z.array(z.enum(purchaseWarnings)),
});

export type Quote = z.infer<typeof quoteSchema>;

export const purchaseApprovalStatuses = ['requested', 'applied', 'rejected', 'withdrawn'] as const;

export type PurchaseApprovalStatus = (typeof purchaseApprovalStatuses)[number];

export const purchaseApprovalStatusLabels: Readonly<Record<PurchaseApprovalStatus, string>> = {
  requested: 'Waiting for approval',
  applied: 'Approved',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

/** One time a supplier was put forward, as it stood when it was asked. */
export const purchaseApprovalSchema = z.object({
  id: idSchema,
  quoteId: idSchema,
  supplier: namedPartySchema,
  amountMinor: z.int(),
  quotesHeld: z.int(),
  quotesWanted: z.int(),
  warnings: z.array(z.enum(purchaseWarnings)),
  reason: z.string(),
  status: z.enum(purchaseApprovalStatuses),
  approvals: z.int(),
  requiredApprovals: z.int(),
  canDecide: z.boolean(),
  canWithdraw: z.boolean(),
  requestedBy: z.string().nullable(),
  createdAt: timestampSchema,
  settledBy: z.string().nullable(),
  settledAt: timestampSchema.nullable(),
});

export type PurchaseApproval = z.infer<typeof purchaseApprovalSchema>;

export const purchaseSchema = purchaseRowSchema.extend({
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  need: z.string(),
  /** The rule for what it is expected to cost, or for the quote put forward. */
  rule: buyingRuleSchema,
  quoteList: z.array(quoteSchema),
  /** Latest first. */
  approvals: z.array(purchaseApprovalSchema),
  contract: z.object({ id: idSchema, reference: z.string() }).nullable(),
  cancelReason: z.string(),
  documents: z.array(documentSchema),
});

export type Purchase = z.infer<typeof purchaseSchema>;

export const purchaseShows = ['open', ...purchaseStates, 'all'] as const;

export type PurchaseShow = (typeof purchaseShows)[number];

export const purchaseShowLabels: Readonly<Record<PurchaseShow, string>> = {
  open: 'Not yet under contract',
  ...purchaseStateLabels,
  all: 'Every purchase',
};

export const purchaseQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(purchaseShows).default('open'),
  project: idSchema.optional(),
  page: pageSchema,
});

export type PurchaseQuery = z.input<typeof purchaseQuerySchema>;

/** Newest first. */
export const purchaseListSchema = z.object({
  purchases: z.array(purchaseRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type PurchaseList = z.infer<typeof purchaseListSchema>;
