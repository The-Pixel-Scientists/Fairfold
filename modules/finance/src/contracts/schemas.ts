// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Payments' routes take and answer (ADR 0041, ADR 0043, ADR 0052).
//
// - Bank details are a UK account, an IBAN, or another account outside the
//   UK with its bank's BIC (accounts.ts), entered whole and never sent back
//   whole except through the reveal route. Every other answer shows the last
//   four characters of the account number or IBAN alone.
// - A version of a payee's details is proposed, then approved or rejected.
//   Approved details wait out a cooling-off period before they are active,
//   and a later active version replaces an earlier one. The status here is
//   worked out from the stored one and the time.
// - A payment request is another tool's ask to pay a payee an amount by a
//   date. It waits, goes into a run, and is paid by that run or cancelled.
// - Amounts are whole pence, in pounds.

import { idSchema } from '@pixel-scientists/domain';
import { rejectionReasons } from '@pixel-scientists/domain/workflow';
import { z } from 'zod';

import { currencySchema, rateSchema } from '@pixel-scientists/domain/platform';
import { isCountryCode } from '@pixel-scientists/party/contracts';

import { bankAccountKinds, isBankCode, isBic, isIban, isInternationalAccount } from './accounts.ts';
import { financeMessages, says } from './messages.ts';

/** The most payments one run holds. */
export const MAX_RUN_ITEMS = 500;

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const time = z.iso.datetime();
const date = z.iso.date();

/** A sort code as typed: 6 digits, with or without spaces or hyphens between the pairs. */
const sortCode = z
  .string()
  .trim()
  .refine(
    (value) => /^[0-9]{2}[ -]?[0-9]{2}[ -]?[0-9]{2}$/.test(value),
    says(financeMessages.sortCode),
  );

/** An account number as typed: 8 digits, with or without spaces. */
const accountNumber = z
  .string()
  .trim()
  .refine(
    (value) => /^[0-9 ]{8,12}$/.test(value) && value.replaceAll(' ', '').length === 8,
    says(financeMessages.accountNumber),
  );

/** The digits of a sort code or account number as typed, which is how they are kept. */
export const digitsOf = (value: string): string => value.replace(/[^0-9]/g, '');

const accountName = z
  .string()
  .trim()
  .max(140)
  .refine((value) => value !== '', says(financeMessages.accountName))
  .refine((value) => !HIDDEN.test(value), says(financeMessages.hiddenCharacters));

const bic = z
  .string()
  .trim()
  .refine((value) => isBic(value), says(financeMessages.bic));

const ukDetailsSchema = z.strictObject({
  kind: z.literal('uk'),
  accountName,
  sortCode,
  accountNumber,
  /** A building society roll number, where the account has one. */
  rollNumber: z
    .string()
    .trim()
    .refine((value) => /^[A-Za-z0-9 ./-]{0,18}$/.test(value), says(financeMessages.rollNumber))
    .default(''),
});

const ibanDetailsSchema = z.strictObject({
  kind: z.literal('iban'),
  accountName,
  iban: z
    .string()
    .trim()
    .refine((value) => isIban(value), says(financeMessages.iban)),
  /** The bank's BIC, where the funder's bank needs one to pay an IBAN. */
  bic: z
    .string()
    .trim()
    .refine((value) => value === '' || isBic(value), says(financeMessages.bic))
    .default(''),
});

const internationalDetailsSchema = z.strictObject({
  kind: z.literal('international'),
  accountName,
  /** Where the bank is: an ISO 3166-1 alpha-2 code. */
  country: z
    .string()
    .trim()
    .refine((value) => isCountryCode(value), says(financeMessages.country)),
  bic,
  accountNumber: z
    .string()
    .trim()
    .refine((value) => isInternationalAccount(value), says(financeMessages.internationalAccount)),
  /** A national bank code, such as a US routing number or an Indian IFSC, where the country uses one. */
  bankCode: z
    .string()
    .trim()
    .refine((value) => isBankCode(value), says(financeMessages.bankCode))
    .default(''),
});

export const bankDetailsInputSchema = z.discriminatedUnion('kind', [
  ukDetailsSchema,
  ibanDetailsSchema,
  internationalDetailsSchema,
]);

export type BankDetailsInput = z.input<typeof bankDetailsInputSchema>;

/** Where a version of a payee's bank details stands, with the words the console shows. */
export const bankDetailsStatuses = {
  proposed: 'Waiting for approval',
  cooling_off: 'Approved, not yet in use',
  active: 'In use',
  replaced: 'Replaced',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
} as const;

export type BankDetailsStatus = keyof typeof bankDetailsStatuses;

const keysOf = <T extends object>(record: T) =>
  Object.keys(record) as [keyof T & string, ...(keyof T & string)[]];

/** How an approver checked the details with the payee, away from the request that brought them. */
export const verificationMethods = {
  phone_on_record: 'Phoned the payee on a number already on record',
  in_person: 'Checked with the payee in person',
  existing_portal_account: 'The payee confirmed through their existing account',
} as const;

export type VerificationMethod = keyof typeof verificationMethods;

/** Why details that were proposed or approved are not to be used. */
export const closeReasons = {
  entered_in_error: 'Entered in error',
  not_verified: 'Could not be checked with the payee',
  payee_did_not_ask: 'The payee did not ask for this change',
  suspected_fraud: 'Suspected fraud',
} as const;

export type CloseReason = keyof typeof closeReasons;

/** What a Confirmation of Payee check found. `not_checked` until a provider is connected. */
export const copResults = {
  match: 'Name matches',
  close_match: 'Name is a close match',
  no_match: 'Name does not match',
  not_checked: 'Not checked',
  unavailable: 'Check not available',
} as const;

export type CopResult = keyof typeof copResults;

export const approveBankDetailsSchema = z.strictObject({
  method: z.enum(keysOf(verificationMethods), says(financeMessages.method)),
});

export const rejectBankDetailsSchema = z.strictObject({
  reason: z.enum(keysOf(closeReasons), says(financeMessages.closeReason)),
});

export const closeBankDetailsSchema = rejectBankDetailsSchema;

const approvalSchema = z.object({
  requestId: idSchema,
  status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']),
  approvals: z.int(),
  requiredApprovals: z.int(),
  /** Whether the member reading may decide it now. */
  canDecide: z.boolean(),
  /** Whether all that stops them is the organisation's delegated authority, which they do not hold. */
  needsAuthority: z.boolean(),
});

export type ApprovalSummary = z.infer<typeof approvalSchema>;

export const bankDetailsVersionSchema = z.object({
  id: idSchema,
  payeePartyId: idSchema,
  kind: z.enum(keysOf(bankAccountKinds)),
  /** Where the bank is, as an ISO 3166-1 alpha-2 code. */
  country: z.string(),
  /** The bank's BIC, which names the bank and not the payee, or null where there is none. */
  bic: z.string().nullable(),
  /** The last four characters of the account number or IBAN, or null once the details are deleted. */
  accountLast4: z.string().nullable(),
  status: z.enum(keysOf(bankDetailsStatuses)),
  copResult: z.enum(keysOf(copResults)),
  proposedBy: idSchema,
  proposedAt: time,
  approvedAt: time.nullable(),
  /** When approved details become the ones payments use. */
  activeFrom: time.nullable(),
  closeReason: z.enum(keysOf(closeReasons)).nullable(),
  /** The members who have recorded a check of these details with the payee. */
  verifiedBy: z.array(idSchema),
  /** Whether another payee has, or had, the same account. */
  sameDetailsElsewhere: z.boolean(),
  approval: approvalSchema.nullable(),
  /**
   * The name on the account, for a member who can approve or reject these
   * details now. Null for anybody else, who asks for the full details (#1145).
   */
  accountName: z.string().nullable().default(null),
});

export type BankDetailsVersion = z.infer<typeof bankDetailsVersionSchema>;

export const bankDetailsListSchema = z.object({
  payeePartyId: idSchema,
  payeeName: z.string(),
  /** Newest first. */
  versions: z.array(bankDetailsVersionSchema),
});

export type BankDetailsList = z.infer<typeof bankDetailsListSchema>;

/** The whole details, from the reveal route alone. */
export const bankDetailsRevealSchema = z.object({
  id: idSchema,
  kind: z.enum(keysOf(bankAccountKinds)),
  country: z.string(),
  accountName: z.string(),
  /** Empty for an account outside the UK. */
  sortCode: z.string(),
  /** The UK or other account number; empty for an IBAN. */
  accountNumber: z.string(),
  rollNumber: z.string(),
  /** Empty unless the kind is iban. */
  iban: z.string(),
  /** Empty where there is none. */
  bic: z.string(),
  bankCode: z.string(),
});

export type BankDetailsReveal = z.infer<typeof bankDetailsRevealSchema>;

/** Whether a payee can be paid, with the words the console shows. */
export const payeeStates = {
  none: 'No bank details',
  proposed: 'Bank details waiting for approval',
  cooling_off: 'Bank details approved, not yet in use',
  active: 'Ready to pay',
} as const;

export type PayeeState = keyof typeof payeeStates;

export const payeeSchema = z.object({
  partyId: idSchema,
  name: z.string(),
  /** The best state of the payee's details: in use, else approved, else waiting, else none. */
  bankDetails: z.enum(keysOf(payeeStates)),
  /** Whether a change waits for approval or for its cooling-off period, beside any details in use. */
  changePending: z.boolean(),
  accountLast4: z.string().nullable(),
  waitingCount: z.int(),
  waitingMinor: z.int(),
});

export type Payee = z.infer<typeof payeeSchema>;

export const payeeListSchema = z.object({
  currency: currencySchema,
  payees: z.array(payeeSchema),
});

export type PayeeList = z.infer<typeof payeeListSchema>;

/** Where a payment request stands, with the words the console shows. */
export const paymentRequestStatuses = {
  waiting: 'Waiting',
  in_run: 'In a payment run',
  paid: 'Paid',
  /** Paid, then sent back by the bank (#285): a request made again pays it. */
  returned: 'Came back from the bank',
  cancelled: 'Cancelled',
} as const;

export type PaymentRequestStatus = keyof typeof paymentRequestStatuses;

export const sourceSchema = z.object({
  /** The tool that asked, such as `grants`. */
  module: z.string(),
  /** What the payment is for there, such as `award_payment`. */
  kind: z.string(),
  id: idSchema,
});

/** Why a bank sent a payment back (#285), with the words the console shows. */
export const returnReasons = {
  account_closed: 'The account is closed',
  account_details: 'The sort code or account number is wrong',
  name_mismatch: 'The name does not match the account',
  refused: "The payee's bank refused it",
  other: 'Something else',
} as const;

export type ReturnReason = keyof typeof returnReasons;

/** A paid payment the bank sent back: when, why, and the request that pays it again, if any. */
export const cameBackSchema = z.object({
  on: date,
  reason: z.enum(keysOf(returnReasons)),
  note: z.string(),
  /** The request that pays it again, while one is live. */
  againId: idSchema.nullable(),
});

export type CameBack = z.infer<typeof cameBackSchema>;

/** A request that pays again what came back from the bank (#285). */
export const paysAgainSchema = z.object({
  /** The request that came back. */
  requestId: idSchema,
  cameBackOn: date,
  reason: z.enum(keysOf(returnReasons)),
  /**
   * Whether it would go to the bank details the bank sent the money back
   * from: those the payee has in use or, once a run has it, those the run pays.
   */
  sameDetails: z.boolean(),
});

export type PaysAgain = z.infer<typeof paysAgainSchema>;

export const paymentRequestSchema = z.object({
  id: idSchema,
  payeePartyId: idSchema,
  payeeName: z.string(),
  amountMinor: z.int(),
  currency: currencySchema,
  /**
   * The amount in the funder's base currency, at the rate recorded when the
   * request came in (#144). `rate` is null when it was already in the base.
   */
  base: z.object({
    amountMinor: z.int(),
    currency: currencySchema,
    rate: rateSchema.nullable(),
  }),
  dueOn: date,
  source: sourceSchema,
  status: z.enum(keysOf(paymentRequestStatuses)),
  /** The run the request is in, while it is in one. */
  runId: idSchema.nullable(),
  paidOn: date.nullable(),
  /** Whether the payee has bank details in use, so a run can take the request now. */
  payable: z.boolean(),
  requestedAt: time,
  /** For a request that came back from the bank (#285). */
  cameBack: cameBackSchema.nullable().default(null),
  /** For a request that pays again one that came back. */
  paysAgain: paysAgainSchema.nullable().default(null),
  /** The day it left the bank, by the line of the bank's export it is matched to (ADR 0122). */
  leftBankOn: date.nullable().default(null),
  /** The number of its record in the accounts package, once there is one. */
  accountsNumber: z.string().nullable().default(null),
  /** Whether the grant's offer has been withdrawn since the payment was asked for (#1129). */
  offerWithdrawn: z.boolean().default(false),
});

export type PaymentRequest = z.infer<typeof paymentRequestSchema>;

export const paymentRequestQuerySchema = z.strictObject({
  status: z.enum(keysOf(paymentRequestStatuses)).optional(),
});

/** The most payment requests a list answer holds. */
export const MAX_LISTED_REQUESTS = 500;

const requestAmountsSchema = z.array(z.object({ currency: currencySchema, totalMinor: z.int() }));

/**
 * Every request the filter matches, listed or not, counted by the database:
 * how many and what they come to in the base currency each was recorded in.
 */
export const paymentRequestTotalsSchema = z.object({
  payments: z.int(),
  amounts: requestAmountsSchema,
  /** Those due on or before 30 days from the funder's today, and how many are past their date. */
  dueSoon: z.object({ amounts: requestAmountsSchema, overdue: z.int() }),
  /** Those whose payee has no bank details in use, and how many payees that is. */
  notPayable: z.object({ payments: z.int(), payees: z.int(), amounts: requestAmountsSchema }),
  /**
   * Those that pay again a payment the bank sent back and whose payee still
   * has the same bank details in use.
   */
  sameDetails: z.int().optional(),
});

export type PaymentRequestTotals = z.infer<typeof paymentRequestTotalsSchema>;

export const paymentRequestListSchema = z.object({
  currency: currencySchema,
  /** Soonest due first; at most 500. */
  requests: z.array(paymentRequestSchema),
  /** True where more match than `requests` holds. */
  truncated: z.boolean().optional(),
  /** Given where the list is cut short, so no figure is added up from part of a list. */
  totals: paymentRequestTotalsSchema.optional(),
});

export type PaymentRequestList = z.infer<typeof paymentRequestListSchema>;

/** The most payments a ledger answer lists; its totals and months still cover every one. */
export const MAX_LEDGER_ROWS = 5000;

/**
 * The payments made between two dates, on or after `from` and on or before
 * `to`, by the date the bank paid them; of one payee where one is given. The
 * last twelve months to today where the dates are left out.
 */
export const paymentLedgerQuerySchema = z.strictObject({
  from: date.optional(),
  to: date.optional(),
  payee: idSchema.optional(),
});

export type PaymentLedgerQuery = z.infer<typeof paymentLedgerQuerySchema>;

/** Every payment made in a span of time: the paid side of the books. */
export const paymentLedgerSchema = z.object({
  /** The funder's base currency, which the totals and months are in (#144). */
  currency: currencySchema,
  from: date,
  to: date,
  /**
   * What went out, and what of it the bank sent back in the span, by the day
   * it came back (#285). A payment that came back still counts as paid on
   * the day it went out.
   */
  totals: z.object({
    payments: z.int(),
    paidMinor: z.int(),
    returned: z.int().default(0),
    returnedMinor: z.int().default(0),
  }),
  /** Paid by month, earliest first, every month in the span. */
  months: z.array(
    z.object({
      month: z.string(),
      payments: z.int(),
      paidMinor: z.int(),
      returnedMinor: z.int().default(0),
    }),
  ),
  /** Newest paid first, with any that came back; at most MAX_LEDGER_ROWS. */
  payments: z.array(paymentRequestSchema),
  /** Whether more payments matched than are listed. */
  truncated: z.boolean(),
});

export type PaymentLedger = z.infer<typeof paymentLedgerSchema>;

/** Where a payment run stands, with the words the console shows. */
export const paymentRunStatuses = {
  draft: 'Draft',
  submitted: 'Waiting for approval',
  approved: 'Approved, ready to release',
  released: 'File released',
  paid: 'Paid',
  cancelled: 'Cancelled',
} as const;

export type PaymentRunStatus = keyof typeof paymentRunStatuses;

/** Why an approved run cannot be released, as the database finds it. */
export const releaseProblems = [
  'approval_needed',
  'empty',
  'bank_details_changed',
  'approver_entered_details',
  'approvers_not_independent',
] as const;

export type ReleaseProblem = (typeof releaseProblems)[number];

export const paymentRunInputSchema = z.strictObject({
  /** Take every waiting payment due on or before this date. */
  dueBy: date.optional(),
  /** Or take exactly these waiting payments. */
  requestIds: z
    .array(idSchema)
    .min(1, says(financeMessages.requests))
    .max(MAX_RUN_ITEMS, says(financeMessages.requests))
    .optional(),
  /** The currency the run pays (#144). Left out, that of the soonest payment. */
  currency: currencySchema.optional(),
});

export type PaymentRunInput = z.infer<typeof paymentRunInputSchema>;

export const paymentRunItemSchema = z.object({
  requestId: idSchema,
  payeePartyId: idSchema,
  /** The payee's name when they were put in the run. */
  payeeName: z.string(),
  /** Their name now, where it has changed since (#1142). */
  payeeNameNow: z.string().nullable().default(null),
  accountLast4: z.string().nullable(),
  amountMinor: z.int(),
  dueOn: date,
  /** The reference the payment file gives the bank, which the payee sees on their statement. */
  reference: z.string(),
  /** The first payment to these bank details: worth a second look. */
  newAccount: z.boolean(),
  /** The account is, or was, on record for another payee too. */
  sameDetailsElsewhere: z.boolean().default(false),
  /** New bank details for this payee wait for approval, while the run pays the old ones (#1136). */
  changeWaiting: z.boolean().default(false),
  /**
   * Whether the payee may be on a sanctions list, for a member who may
   * approve payment runs and no one else. Null where nothing is known, or
   * where the member may not be told.
   */
  sanctions: z.enum(['confirmed', 'possible']).nullable().default(null),
  source: sourceSchema,
  /** Where the bank sent this payment back (#285). */
  cameBack: cameBackSchema.nullable().default(null),
  /** Where it pays again one that came back. */
  paysAgain: paysAgainSchema.nullable().default(null),
  /**
   * An earlier run, cancelled since, whose payment file this payment was
   * already in, and when that file was last saved: it may have been paid (#1130).
   */
  earlierFile: z.object({ runId: idSchema, savedAt: time }).nullable().default(null),
  /** Whether the grant's offer has been withdrawn since the payment was asked for (#1129). */
  offerWithdrawn: z.boolean().default(false),
});

export type PaymentRunItem = z.infer<typeof paymentRunItemSchema>;

export const paymentRunSummarySchema = z.object({
  id: idSchema,
  status: z.enum(keysOf(paymentRunStatuses)),
  createdBy: idSchema,
  createdAt: time,
  itemCount: z.int(),
  totalMinor: z.int(),
  currency: currencySchema,
  releasedAt: time.nullable(),
  /** How many times the payment file has been made. */
  releaseCount: z.int(),
  paidOn: date.nullable(),
});

export type PaymentRunSummary = z.infer<typeof paymentRunSummarySchema>;

/** The groups the runs list filters by: open is any run not yet paid or cancelled (#276). */
export const paymentRunGroups = {
  open: 'Not yet paid',
  paid: 'Paid',
  cancelled: 'Cancelled',
} as const;

export type PaymentRunGroup = keyof typeof paymentRunGroups;

/** The runs a page of the list holds. */
export const RUNS_PAGE_SIZE = 50;

export const paymentRunQuerySchema = z.strictObject({
  status: z.enum(keysOf(paymentRunGroups)).optional(),
  /** Only runs the bank paid on or after this day. */
  paidFrom: date.optional(),
  /** Where the next page starts, from the last page's nextCursor. */
  cursor: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,200}$/)
    .optional(),
});

export type PaymentRunQuery = z.infer<typeof paymentRunQuerySchema>;

export const paymentRunListSchema = z.object({
  /** Newest first, a page at a time. */
  runs: z.array(paymentRunSummarySchema),
  /**
   * Every run the filter matches, not just this page's: how many, and their
   * totals by currency, with what of each the bank has since sent back (#960).
   */
  totals: z.object({
    runs: z.int(),
    amounts: z.array(
      z.object({
        currency: currencySchema,
        totalMinor: z.int(),
        returnedMinor: z.int().default(0),
      }),
    ),
  }),
  nextCursor: z.string().nullable(),
});

export type PaymentRunList = z.infer<typeof paymentRunListSchema>;

export const skipReasons = {
  no_bank_details: 'No approved bank details',
  cooling_off: 'Bank details approved, not yet in use',
  other_currency: 'In another currency: a run pays one currency',
} as const;

export const paymentRunSchema = paymentRunSummarySchema.extend({
  items: z.array(paymentRunItemSchema),
  approval: approvalSchema.nullable(),
  /**
   * Payees whose bank details every approver of the run approved too, so that
   * it cannot be released as it stands, and who could approve it instead:
   * nobody, where the list is empty (#1138).
   */
  heldUpBy: z
    .array(
      z.object({ payeePartyId: idSchema, payeeName: z.string(), approvers: z.array(z.string()) }),
    )
    .default([]),
  /** Why the run cannot be released now, or null where it can or is past release. */
  releaseProblem: z.enum(releaseProblems).nullable(),
  /** The payment file's SHA-256, in hex, as last released. */
  fileSha256: z.string().nullable(),
  /**
   * Who took each step, by name: null for a step not taken, or a member with
   * no name on record. Approvers are those of the run's current approval.
   */
  people: z.object({
    madeBy: z.string().nullable(),
    approvedBy: z.array(z.string()),
    releasedBy: z.string().nullable(),
    paidBy: z.string().nullable(),
  }),
});

export type PaymentRun = z.infer<typeof paymentRunSchema>;

/** A new run, with the waiting payments it could not take and why. */
export const paymentRunCreatedSchema = paymentRunSchema.extend({
  skipped: z.array(z.object({ requestId: idSchema, reason: z.enum(keysOf(skipReasons)) })),
});

export type PaymentRunCreated = z.infer<typeof paymentRunCreatedSchema>;

export const rejectRunSchema = z.strictObject({
  reasonCode: z.enum(rejectionReasons, says(financeMessages.rejectionReason)),
});

/** The payment file: made for this download, and kept nowhere (ADR 0052). */
export const paymentFileSchema = z.object({
  fileName: z.string(),
  /** The file's text, as CSV in UTF-8. */
  csv: z.string(),
  /** The SHA-256 of the file's bytes, in hex, which the audit log keeps. */
  sha256: z.string(),
  releaseCount: z.int(),
});

export type PaymentFile = z.infer<typeof paymentFileSchema>;

/** What the bank said when it sent a payment back (#285). */
export const returnInputSchema = z.strictObject({
  returnedOn: date.refine(
    (value) => value <= new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
    says(financeMessages.returnedOn),
  ),
  reason: z.enum(keysOf(returnReasons), says(financeMessages.returnReason)),
  note: z
    .string()
    .trim()
    .max(500, says(financeMessages.returnNote))
    .refine((value) => !HIDDEN.test(value), says(financeMessages.hiddenCharacters))
    .default(''),
});

export type ReturnInput = z.input<typeof returnInputSchema>;

/** A return recorded: the payment that came back, and the one that pays it again. */
export const paymentReturnSchema = z.object({
  returned: paymentRequestSchema,
  again: paymentRequestSchema,
});

export type PaymentReturn = z.infer<typeof paymentReturnSchema>;

export const markPaidSchema = z.strictObject({
  // A day's grace for a funder ahead of UTC: the server refuses a day after the funder's own today.
  paidOn: date.refine(
    (value) => value <= new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
    says(financeMessages.paidOn),
  ),
});
