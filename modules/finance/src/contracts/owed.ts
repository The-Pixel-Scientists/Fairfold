// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money owed to the organisation (ADR 0041, ADR 0073, issue 390): what was
// agreed, when it is due, what has come in and how the payer was chased. A
// receivable is tracked and chased, never lent: nothing here has a rate, a
// fee or a balance of its own. What is still owed is worked out from the
// receipts each time (owed-position.ts).
//
// The kinds of money owed and the wording of the reminders are the
// organisation's own. Money that came from a grant names it, and money that
// comes in for it is recorded on that grant in the same step.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import {
  amount,
  choice,
  dateSchema,
  day,
  issueOf,
  KEY_PATTERN,
  line,
  onceEach,
  pageSchema,
  paragraphs,
  searchSchema,
  shaped,
  timestampSchema,
  whole,
  words,
} from './fields.ts';
import { REFERENCE_PATTERN } from './ledger.ts';
import { financeMessages, says } from './messages.ts';

export const MAX_OWED_KINDS = 30;
export const MAX_OWED_TEMPLATES = 20;
export const MAX_OWED_DATES = 120;
export const OWED_PAGE_SIZE = 25;

/** How often a payer is chased as shipped: a fortnight after the last time. */
export const DEFAULT_CHASE_DAYS = 14;

export const owedKindSchema = z.object({
  key: shaped(KEY_PATTERN, financeMessages.owedKindKey),
  label: line(60, financeMessages.owedKindLabel),
  about: paragraphs(500, financeMessages.owedAbout),
  archived: z.boolean(),
});

export type OwedKind = z.infer<typeof owedKindSchema>;

export const owedTemplateSchema = z.object({
  key: shaped(KEY_PATTERN, financeMessages.owedKindKey),
  name: line(80, financeMessages.owedTemplateName),
  subject: line(200, financeMessages.owedSubject),
  body: words(5000, financeMessages.owedBody),
});

export type OwedTemplate = z.infer<typeof owedTemplateSchema>;

/** What a reminder's wording may name, each filled in when it is written. */
export const owedPlaceholders = {
  payer: 'who owes it',
  amount: 'how much is still owed',
  late: 'how much of it is late',
  due: 'the date it was due, or is next due',
  reference: 'your reference for it',
  organisation: 'your organisation',
} as const;

export type OwedPlaceholder = keyof typeof owedPlaceholders;

/** The wording with each `{{placeholder}}` filled in. One it does not know is left as it is. */
export function fillTemplate(
  text: string,
  values: Readonly<Record<OwedPlaceholder, string>>,
): string {
  return text.replaceAll(/\{\{\s*([a-z]+)\s*\}\}/g, (whole: string, name: string) =>
    Object.hasOwn(values, name) ? values[name as OwedPlaceholder] : whole,
  );
}

/** A sentence that says how much is late, up to its full stop or the end of its line. */
const LATE_SENTENCE = /[^.!?\n]*\{\{\s*late\s*\}\}[^.!?\n]*(?:[.!?]+[ \t]*|(?=\n|$))/g;

/**
 * A reminder's words for money that is not late yet. A sentence that says
 * how much is late is left out, because "£0 is late" is true of nothing.
 * Words that say nothing else are left as they are.
 */
export function withoutLate(text: string): string {
  const rest = text
    .replaceAll(LATE_SENTENCE, '')
    .replaceAll(/[ \t]+$/gm, '')
    .replaceAll(/\n{3,}/g, '\n\n');
  return rest.trim() === '' ? text : rest;
}

const kind = (key: string, label: string, about: string): OwedKind => ({
  key,
  label,
  about,
  archived: false,
});

export const shippedOwedKinds: readonly OwedKind[] = [
  kind('unspent', 'Unspent grant', 'Money a grantee did not spend and has agreed to send back.'),
  kind('overpaid', 'Overpayment', 'More was paid than was agreed.'),
  kind(
    'recoverable',
    'Recoverable grant',
    'A grant made on the understanding that some or all of it is paid back. It carries no interest and no fees.',
  ),
  kind('clawback', 'Condition not met', 'Money to come back because a condition was not met.'),
  kind('other', 'Something else', ''),
];

export const shippedOwedTemplates: readonly OwedTemplate[] = [
  {
    key: 'coming_up',
    name: 'Coming up',
    subject: 'A payment to {{organisation}} is due on {{due}}',
    body: [
      'Dear {{payer}},',
      '',
      'This is a reminder that a payment to {{organisation}} is due on {{due}}. {{amount}} is still owed in all.',
      '',
      'Please quote {{reference}} when you pay. If the date is a problem, get in touch and we can talk about it.',
      '',
      'Kind regards,',
      '{{organisation}}',
    ].join('\n'),
  },
  {
    key: 'first_reminder',
    name: 'First reminder',
    subject: 'A payment to {{organisation}} is late',
    body: [
      'Dear {{payer}},',
      '',
      'We expected a payment by {{due}} and have not had it yet. {{late}} is late.',
      '',
      'If you have already paid, thank you, and please ignore this. If not, please pay it as soon as you can and quote {{reference}}.',
      '',
      'If you cannot pay it now, get in touch so we can agree what to do.',
      '',
      'Kind regards,',
      '{{organisation}}',
    ].join('\n'),
  },
  {
    key: 'second_reminder',
    name: 'Second reminder',
    subject: 'Second reminder: a payment to {{organisation}} is late',
    body: [
      'Dear {{payer}},',
      '',
      'We wrote to you before about a payment that was due on {{due}}. {{late}} is still late.',
      '',
      'Please pay it, quoting {{reference}}, or get in touch this week to agree new dates.',
      '',
      'Kind regards,',
      '{{organisation}}',
    ].join('\n'),
  },
];

export const owedSettingsInputSchema = z
  .strictObject({
    kinds: z
      .array(owedKindSchema.strict())
      .min(1, says(financeMessages.owedKindOpen))
      .max(MAX_OWED_KINDS, says(financeMessages.owedKindLimit)),
    templates: z
      .array(owedTemplateSchema.strict())
      .min(1, says(financeMessages.owedTemplateLimit))
      .max(MAX_OWED_TEMPLATES, says(financeMessages.owedTemplateLimit)),
    /** Days after the last reminder that late money is ready to be chased again. */
    chaseDays: whole(1, 365, financeMessages.owedChaseDays),
  })
  .superRefine(({ kinds, templates }, ctx) => {
    const once = financeMessages.owedKindOnce;
    onceEach(
      ctx,
      kinds,
      (at) => ['kinds', at, 'key'],
      (entry) => entry.key,
      once,
    );
    onceEach(
      ctx,
      kinds,
      (at) => ['kinds', at, 'label'],
      (entry) => entry.label.toLowerCase(),
      once,
    );
    const template = financeMessages.owedTemplateOnce;
    onceEach(
      ctx,
      templates,
      (at) => ['templates', at, 'key'],
      (entry) => entry.key,
      template,
    );
    onceEach(
      ctx,
      templates,
      (at) => ['templates', at, 'name'],
      (entry) => entry.name.toLowerCase(),
      template,
    );
    if (kinds.every((entry) => entry.archived)) {
      ctx.addIssue({ code: 'custom', path: ['kinds'], ...issueOf(financeMessages.owedKindOpen) });
    }
  });

export type OwedSettingsInput = z.infer<typeof owedSettingsInputSchema>;

export const owedSettingsSchema = z.object({
  kinds: z.array(owedKindSchema),
  templates: z.array(owedTemplateSchema),
  chaseDays: z.int(),
});

export type OwedSettings = z.infer<typeof owedSettingsSchema>;

/** As they are read, with when they were last saved: null until the organisation saves some. */
export const savedOwedSettingsSchema = owedSettingsSchema.extend({
  updatedAt: timestampSchema.nullable(),
});

export type SavedOwedSettings = z.infer<typeof savedOwedSettingsSchema>;

export const shippedOwedSettings: OwedSettings = {
  kinds: [...shippedOwedKinds],
  templates: [...shippedOwedTemplates],
  chaseDays: DEFAULT_CHASE_DAYS,
};

/** Where money owed stands. All but the last two are worked out each time it is read. */
export const owedStates = {
  late: 'Late',
  due_soon: 'Due soon',
  open: 'Not due yet',
  settled: 'Paid in full',
  written_off: 'Written off',
  cancelled: 'Cancelled',
} as const;

export type OwedState = keyof typeof owedStates;

const keysOf = <T extends object>(record: T) =>
  Object.keys(record) as [keyof T & string, ...(keyof T & string)[]];

/** What the list can be narrowed to. */
export const owedShows = {
  open: 'Still owed',
  chase: 'Ready to chase',
  late: 'Late',
  due_soon: 'Due soon',
  write_off: 'Write-off waiting for approval',
  settled: 'Paid in full',
  closed: 'Written off or cancelled',
  all: 'Everything',
} as const;

export type OwedShow = keyof typeof owedShows;

const reference = shaped(REFERENCE_PATTERN, financeMessages.owedReference);

const dueSchema = z.strictObject({
  dueOn: day(financeMessages.owedDueOn),
  amountMinor: amount(financeMessages.owedDueAmount),
});

const dates = z
  .array(dueSchema)
  .min(1, says(financeMessages.owedDates))
  .max(MAX_OWED_DATES, says(financeMessages.owedDates))
  .superRefine((dues, ctx) => {
    onceEach(
      ctx,
      dues,
      (at) => [at, 'dueOn'],
      (due) => due.dueOn,
      financeMessages.owedDates,
    );
  });

export type OwedDue = z.infer<typeof dueSchema>;

const about = {
  kindKey: shaped(KEY_PATTERN, financeMessages.owedKind),
  /** Left out, the server gives it the next number. */
  reference: reference.nullable(),
  agreedOn: day(financeMessages.owedAgreedOn),
  reason: words(2000, financeMessages.owedReason),
};

export const owedInputSchema = z
  .strictObject({
    payerPartyId: idSchema,
    ...about,
    amountMinor: amount(financeMessages.owedAmount),
    currency: currencySchema,
    /** The grant it came from, where it came from one. */
    grantId: idSchema.nullable(),
    dates,
  })
  .superRefine(({ dates: dues, amountMinor }, ctx) => {
    if (dues.reduce((sum, due) => sum + due.amountMinor, 0) !== amountMinor) {
      ctx.addIssue({ code: 'custom', path: ['dates'], ...issueOf(financeMessages.owedTotal) });
    }
  });

export type OwedInput = z.infer<typeof owedInputSchema>;

/** What can be put right after: never the amount, who owes it or the grant it came from. */
export const owedChangeSchema = z.strictObject({ ...about, reference });

export type OwedChange = z.infer<typeof owedChangeSchema>;

export const owedPlanInputSchema = z.strictObject({
  dates,
  reason: words(1000, financeMessages.owedPlanReason),
});

export type OwedPlanInput = z.infer<typeof owedPlanInputSchema>;

export const owedReceiptInputSchema = z.strictObject({
  receivedOn: day(financeMessages.owedReceivedOn),
  amountMinor: amount(financeMessages.owedReceived),
  reference: reference.nullable(),
  note: paragraphs(1000, financeMessages.owedNote),
});

export type OwedReceiptInput = z.infer<typeof owedReceiptInputSchema>;

/** How a payer was chased. An email is sent from here; the rest are notes of what a member did. */
export const chaseWays = {
  email: 'Email',
  letter: 'Letter',
  call: 'Phone call',
  meeting: 'Meeting',
  other: 'Something else',
} as const;

export type ChaseWay = keyof typeof chaseWays;

export const owedChaseNoteSchema = z.strictObject({
  way: choice(['letter', 'call', 'meeting', 'other'], financeMessages.owedWay),
  chasedOn: day(financeMessages.owedChasedOn),
  note: words(5000, financeMessages.owedChaseNote),
});

export type OwedChaseNote = z.infer<typeof owedChaseNoteSchema>;

export const owedReminderSchema = z.strictObject({
  personId: idSchema,
  templateKey: z.string().regex(KEY_PATTERN).nullable(),
  subject: line(200, financeMessages.owedSubject),
  body: words(5000, financeMessages.owedBody),
});

export type OwedReminder = z.infer<typeof owedReminderSchema>;

export const owedCloseSchema = z.strictObject({
  reason: words(2000, financeMessages.owedCloseReason),
});

export type OwedClose = z.infer<typeof owedCloseSchema>;

const position = {
  state: z.enum(keysOf(owedStates)),
  receivedMinor: z.int(),
  /** Still owed: nothing once it is written off or cancelled. */
  leftMinor: z.int(),
  lateMinor: z.int(),
  /** The oldest date not yet covered by what has come in, when it has passed. */
  lateSince: dateSchema.nullable(),
  /** The next date not yet covered, today or later. */
  nextDueOn: dateSchema.nullable(),
  nextDueMinor: z.int(),
};

const grantSchema = z.object({
  id: idSchema,
  /** The programme it was awarded from. */
  title: z.string(),
  awardedOn: dateSchema.nullable(),
  /** Where it is in the console. */
  path: z.string(),
});

export type OwedGrant = z.infer<typeof grantSchema>;

export const owedSummarySchema = z.object({
  id: idSchema,
  reference: z.string(),
  payer: z.object({ id: idSchema, name: z.string() }),
  kind: z.object({ key: z.string(), label: z.string() }),
  amountMinor: z.int(),
  currency: currencySchema,
  agreedOn: dateSchema,
  ...position,
  lastChasedOn: dateSchema.nullable(),
  /** Late, and long enough since the last reminder to send another. */
  readyToChase: z.boolean(),
  /** Who wrote it off or cancelled it, when and why. Null while it is open. */
  closed: z
    .object({ at: timestampSchema, by: z.string().nullable(), reason: z.string() })
    .nullable()
    .default(null),
  /** Writing off what is left waits for approval. */
  writeOffWaiting: z.boolean(),
});

export type OwedSummary = z.infer<typeof owedSummarySchema>;

export const owedListQuerySchema = z.strictObject({
  show: z.enum(keysOf(owedShows)).default('open'),
  kind: z.string().regex(KEY_PATTERN).optional(),
  payer: idSchema.optional(),
  grant: idSchema.optional(),
  q: searchSchema,
  page: pageSchema,
});

export type OwedListQuery = z.input<typeof owedListQuerySchema>;

const total = z.object({ currency: currencySchema, amountMinor: z.int() });

/** Latest due first where late, then soonest due. */
export const owedListSchema = z.object({
  owed: z.array(owedSummarySchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
  /** What is still owed over every match, in each currency. */
  left: z.array(total),
});

export type OwedList = z.infer<typeof owedListSchema>;

const receiptSchema = z.object({
  id: idSchema,
  receivedOn: dateSchema,
  amountMinor: z.int(),
  reference: z.string().nullable(),
  note: z.string(),
  voided: z.boolean(),
  /** Also recorded as a repayment on the grant it came from. */
  onGrant: z.boolean(),
  by: z.string().nullable(),
});

export type OwedReceipt = z.infer<typeof receiptSchema>;

const planSchema = z.object({
  version: z.int(),
  reason: z.string(),
  agreedAt: timestampSchema,
  by: z.string().nullable(),
  dates: z.array(
    z.object({
      dueOn: dateSchema,
      amountMinor: z.int(),
      /** How much of it what has come in covers, the oldest date first. */
      coveredMinor: z.int(),
    }),
  ),
});

export type OwedPlan = z.infer<typeof planSchema>;

/** Where an emailed reminder stands. A note of a call or a letter is only noted. */
export const chaseStatuses = {
  noted: 'Noted',
  waiting: 'On its way',
  sent: 'Sent',
  skipped: 'Not sent',
  failed: 'Not sent',
} as const;

export type ChaseStatus = keyof typeof chaseStatuses;

const chaseSchema = z.object({
  id: idSchema,
  way: z.enum(keysOf(chaseWays)),
  chasedOn: dateSchema,
  to: z.string().nullable(),
  subject: z.string().nullable(),
  body: z.string().nullable(),
  status: z.enum(keysOf(chaseStatuses)),
  outcomeCode: z.string().nullable(),
  by: z.string().nullable(),
});

export type OwedChase = z.infer<typeof chaseSchema>;

export const writeOffStatuses = {
  requested: 'Waiting for approval',
  applied: 'Approved',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
} as const;

export type WriteOffStatus = keyof typeof writeOffStatuses;

const writeOffSchema = z.object({
  id: idSchema,
  amountMinor: z.int(),
  reason: z.string(),
  status: z.enum(keysOf(writeOffStatuses)),
  approvals: z.int(),
  requiredApprovals: z.int(),
  canDecide: z.boolean(),
  canWithdraw: z.boolean(),
  by: z.string().nullable(),
  askedAt: timestampSchema,
  settledBy: z.string().nullable(),
  settledAt: timestampSchema.nullable(),
});

export type OwedWriteOff = z.infer<typeof writeOffSchema>;

export const owedDetailSchema = owedSummarySchema.extend({
  reason: z.string(),
  closeReason: z.string(),
  closedAt: timestampSchema.nullable(),
  closedBy: z.string().nullable(),
  createdAt: timestampSchema,
  createdBy: z.string().nullable(),
  /** When its details were last changed, or it was closed or opened again. */
  updatedAt: timestampSchema,
  grant: grantSchema.nullable(),
  /** The dates agreed now first, then those they replaced. */
  plans: z.array(planSchema),
  receipts: z.array(receiptSchema),
  chases: z.array(chaseSchema),
  writeOffs: z.array(writeOffSchema),
  /** Where the link to the accounts package says it stands, if it was sent. */
  accountsRecordId: idSchema.nullable(),
});

export type OwedDetail = z.infer<typeof owedDetailSchema>;

/** What a member needs to write a reminder: who may be written to, and the wording filled in. */
export const owedReminderChoicesSchema = z.object({
  people: z.array(z.object({ id: idSchema, name: z.string(), canEmail: z.boolean() })),
  templates: z.array(owedTemplateSchema),
});

export type OwedReminderChoices = z.infer<typeof owedReminderChoicesSchema>;

/** By who owes the money, or by the grant it came from. */
export const owedChoicesQuerySchema = z.strictObject({
  payer: idSchema.optional(),
  grant: idSchema.optional(),
});

export type OwedChoicesQuery = z.infer<typeof owedChoicesQuerySchema>;

/** What the form to record money owed offers, for one payer where it knows them. */
export const owedChoicesSchema = z.object({
  payer: z.object({ id: idSchema, name: z.string() }).nullable(),
  /** The organisation's own currencies, its base currency first. */
  currencies: z.array(currencySchema),
  /** The payer's grants that something was paid on, so that money may be owed back from. */
  grants: z.array(
    grantSchema.extend({
      currency: currencySchema,
      paidMinor: z.int(),
      /** What has already come back on it. */
      repaidMinor: z.int(),
      /** What is recorded as owed on it already, and has not come in. */
      owedMinor: z.int().default(0),
    }),
  ),
});

export type OwedChoices = z.infer<typeof owedChoicesSchema>;

/** How long late money has been late. */
export const owedAges = {
  not_due: 'Not due yet',
  to_30: 'Up to 30 days late',
  to_60: '31 to 60 days late',
  to_90: '61 to 90 days late',
  over_90: 'More than 90 days late',
} as const;

export type OwedAge = keyof typeof owedAges;

export const owedOverviewSchema = z.object({
  currency: currencySchema,
  /** One for each currency money is owed in, the base currency first. */
  totals: z.array(
    z.object({
      currency: currencySchema,
      leftMinor: z.int(),
      lateMinor: z.int(),
      dueSoonMinor: z.int(),
    }),
  ),
  /** What came in over the last 12 months, in each currency. */
  received: z.array(total),
  counts: z.object({
    open: z.int(),
    late: z.int(),
    readyToChase: z.int(),
    writeOffsWaiting: z.int(),
  }),
  /** In the base currency alone: amounts in two currencies are never added up. */
  ages: z.array(z.object({ age: z.enum(keysOf(owedAges)), leftMinor: z.int(), owed: z.int() })),
  /** The last 12 months and the next 6, in the base currency. */
  months: z.array(
    z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      receivedMinor: z.int(),
      dueMinor: z.int(),
    }),
  ),
});

export type OwedOverview = z.infer<typeof owedOverviewSchema>;
