// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Contracts with suppliers: what was agreed, when it runs, when it can be
// ended, and when it is paid. Payments, where the organisation uses it,
// pays a contract's payments and answers for whether it did; otherwise a
// person records the day each was paid. Nothing here moves money.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { dcaMessages, says } from './messages.ts';
import { documentSchema, keyedSchema, namedPartySchema } from './projects.ts';
import {
  amount,
  day,
  dateSchema,
  inOrder,
  keyOf,
  line,
  optionalLine,
  pageSchema,
  paragraphs,
  REFERENCE_PATTERN,
  searchSchema,
  shaped,
  timestampSchema,
  whole,
} from './schemas.ts';

export const CONTRACTS_PAGE_SIZE = 25;

/** What a check can find when a contract is recorded or changed. */
export const contractWarnings = [
  'not_approved',
  'over_approved',
  'other_supplier',
  'over_budget',
  'supplier_total',
] as const;

export type ContractWarning = (typeof contractWarnings)[number];

export const contractWarningLabels: Readonly<Record<ContractWarning, string>> = {
  not_approved: 'Your buying rules ask for approval at this amount, and none is recorded.',
  over_approved: 'It is worth more than was approved.',
  other_supplier: 'It is with a different supplier from the one approved.',
  over_budget: 'It takes the project over its budget.',
  supplier_total:
    'Your buying rules ask for approval once this is added to what else this supplier has had in the last 12 months without it.',
};

/** What someone should know before a contract is recorded. */
export function contractProblems(facts: {
  readonly valueMinor: number;
  readonly supplierId: string;
  /** Whether the rule for its value asks for approval. */
  readonly needsApproval: boolean;
  /** The same, with what else the supplier has had without approval (#1109). */
  readonly needsApprovalInTotal?: boolean;
  readonly approved: { readonly supplierId: string; readonly amountMinor: number } | null;
  /** What the project's budget would have left with this contract counted; null with no budget. */
  readonly leftAfterMinor: number | null;
}): ContractWarning[] {
  const found: ContractWarning[] = [];
  const { approved } = facts;
  if (approved === null) {
    if (facts.needsApproval) found.push('not_approved');
  } else {
    if (facts.valueMinor > approved.amountMinor) found.push('over_approved');
    if (facts.supplierId !== approved.supplierId) found.push('other_supplier');
  }
  if (facts.leftAfterMinor !== null && facts.leftAfterMinor < 0) found.push('over_budget');
  if (approved === null && !facts.needsApproval && facts.needsApprovalInTotal === true) {
    found.push('supplier_total');
  }
  return found;
}

/** The warnings that say a contract has had less approval than the rules ask for. */
export const unapprovedWarnings: readonly string[] = [
  'not_approved',
  'over_approved',
  'supplier_total',
] satisfies ContractWarning[];

const contractFields = {
  supplierId: idSchema,
  reference: shaped(REFERENCE_PATTERN, dcaMessages.reference),
  title: line(200, dcaMessages.contractTitle),
  categoryKey: keyOf(dcaMessages.category),
  valueMinor: amount(dcaMessages.contractValue),
  signedOn: day(dcaMessages.signedOn).nullable(),
  startsOn: day(dcaMessages.contractStart),
  endsOn: day(dcaMessages.contractEnd).nullable(),
  noticeDays: whole(0, 730, dcaMessages.noticeDays).nullable(),
  /** Whether it carries on past its last day unless someone ends it. */
  renews: z.boolean(),
  /** Why it goes ahead in spite of a warning. Needed only where there is one. */
  reason: paragraphs(2000),
};

const dated = { ...says(dcaMessages.contractEnd), path: ['endsOn'] };

export const contractInputSchema = z
  .strictObject({ projectId: idSchema, purchaseId: idSchema.nullable(), ...contractFields })
  .refine(({ startsOn, endsOn }) => inOrder(startsOn, endsOn), dated);

export type ContractInput = z.infer<typeof contractInputSchema>;

export const contractChangeSchema = z
  .strictObject(contractFields)
  .refine(({ startsOn, endsOn }) => inOrder(startsOn, endsOn), dated);

export type ContractChange = z.infer<typeof contractChangeSchema>;

export const endContractSchema = z.strictObject({
  endedOn: day(dcaMessages.endedOn),
  note: paragraphs(2000),
});

export type EndContract = z.infer<typeof endContractSchema>;

export const contractPaymentInputSchema = z.strictObject({
  description: optionalLine(200),
  dueOn: day(dcaMessages.paymentDue),
  amountMinor: amount(dcaMessages.amount),
});

export type ContractPaymentInput = z.infer<typeof contractPaymentInputSchema>;

export const contractPaidSchema = z.strictObject({
  paidOn: day(dcaMessages.paidOn),
  /** What the accounts or the bank know it by. */
  reference: shaped(REFERENCE_PATTERN, dcaMessages.reference).nullable(),
});

export type ContractPaid = z.infer<typeof contractPaidSchema>;

/** `waiting` and `in_run` are with Payments, which answers for `paid` there. */
export const contractPaymentStates = ['planned', 'waiting', 'in_run', 'paid'] as const;

export type ContractPaymentState = (typeof contractPaymentStates)[number];

export const contractPaymentStateLabels: Readonly<Record<ContractPaymentState, string>> = {
  planned: 'Planned',
  waiting: 'Sent to Payments',
  in_run: 'In a payment run',
  paid: 'Paid',
};

export const contractPaymentSchema = z.object({
  id: idSchema,
  description: z.string(),
  dueOn: dateSchema,
  amountMinor: z.int(),
  state: z.enum(contractPaymentStates),
  paidOn: dateSchema.nullable(),
  reference: z.string().nullable(),
  late: z.boolean(),
  /** The day an earlier payment of it came back from the bank, where one did. */
  cameBackOn: dateSchema.nullable(),
  /** Recorded as paid by someone here, who can take that back, rather than paid by Payments. */
  byHand: z.boolean(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});

export type ContractPayment = z.infer<typeof contractPaymentSchema>;

/** `coming` has not started, `ending` is inside the notice or warning time, `over` has passed its last day and nobody has ended it. */
export const contractStates = ['coming', 'running', 'ending', 'over', 'ended'] as const;

export type ContractState = (typeof contractStates)[number];

export const contractStateLabels: Readonly<Record<ContractState, string>> = {
  coming: 'Not started',
  running: 'Running',
  ending: 'Ending soon',
  over: 'Past its last day',
  ended: 'Ended',
};

/** `YYYY-MM-DD`, `days` before `on`. */
export function daysBefore(on: string, days: number): string {
  const date = new Date(`${on}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/** The last day notice can be given, where the contract has both a last day and a notice period. */
export const noticeBy = (contract: {
  readonly endsOn: string | null;
  readonly noticeDays: number | null;
}): string | null =>
  contract.endsOn === null || contract.noticeDays === null
    ? null
    : daysBefore(contract.endsOn, contract.noticeDays);

export function contractState(
  contract: {
    readonly startsOn: string;
    readonly endsOn: string | null;
    readonly noticeDays: number | null;
    readonly renews: boolean;
    readonly endedOn: string | null;
  },
  today: string,
  warnDays: number,
): ContractState {
  const { startsOn, endsOn, endedOn, renews } = contract;
  if (endedOn !== null) return 'ended';
  if (startsOn > today) return 'coming';
  if (endsOn === null) return 'running';
  if (endsOn < today) return renews ? 'running' : 'over';
  return daysBefore(noticeBy(contract) ?? endsOn, warnDays) <= today ? 'ending' : 'running';
}

export const contractRowSchema = z.object({
  id: idSchema,
  reference: z.string(),
  title: z.string(),
  supplier: namedPartySchema,
  project: z.object({
    id: idSchema,
    reference: z.string(),
    name: z.string(),
    closed: z.boolean(),
  }),
  category: keyedSchema,
  currency: currencySchema,
  valueMinor: z.int(),
  paidMinor: z.int(),
  startsOn: dateSchema,
  endsOn: dateSchema.nullable(),
  noticeBy: dateSchema.nullable(),
  renews: z.boolean(),
  state: z.enum(contractStates),
  /** The next payment not yet made. */
  nextPayment: z.object({ dueOn: dateSchema, amountMinor: z.int(), late: z.boolean() }).nullable(),
});

export type ContractRow = z.infer<typeof contractRowSchema>;

export const contractSchema = contractRowSchema.extend({
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  purchase: z.object({ id: idSchema, title: z.string() }).nullable(),
  signedOn: dateSchema.nullable(),
  noticeDays: z.int().nullable(),
  warnings: z.array(z.enum(contractWarnings)),
  reason: z.string(),
  endedOn: dateSchema.nullable(),
  endNote: z.string(),
  payments: z.array(contractPaymentSchema),
  /** Agreed and in no payment yet. */
  unplannedMinor: z.int(),
  /** Whether Payments is on, so a payment can be asked for there. */
  viaPayments: z.boolean(),
  documents: z.array(documentSchema),
  createdAt: timestampSchema,
});

export type Contract = z.infer<typeof contractSchema>;

export const contractShows = [
  'live',
  ...contractStates,
  'late',
  'unapproved',
  'warned',
  'all',
] as const;

export type ContractShow = (typeof contractShows)[number];

export const contractShowLabels: Readonly<Record<ContractShow, string>> = {
  live: 'Contracts not ended',
  ...contractStateLabels,
  late: 'A payment is late',
  unapproved: 'Above what was approved',
  warned: 'Went ahead in spite of a warning',
  all: 'Every contract',
};

export const contractQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(contractShows).default('live'),
  project: idSchema.optional(),
  page: pageSchema,
});

export type ContractQuery = z.input<typeof contractQuerySchema>;

/** Soonest to end first, then those with no last day. */
export const contractListSchema = z.object({
  contracts: z.array(contractRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type ContractList = z.infer<typeof contractListSchema>;
