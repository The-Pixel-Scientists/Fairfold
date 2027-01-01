// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The link to the organisation's accounts package (ADR 0041, ADR 0073,
// issue 389). The package is the book of record. Fairfold sends it the
// awards made, the payments made and what comes back, coded to the
// package's own accounts and categories, and reads back where each record
// stands there. It keeps no balance, and nothing here is ever paid, or
// marked paid, because of what the package says.
//
// Nothing goes without a member sending it. What is ready is worked out
// each time from Fairfold's own records; a record sent, or left out with a
// reason, is kept with what was sent.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { fileLayoutSchema, fileStartKeys } from './accounts-layout.ts';
import { bankReferenceOf } from './bank.ts';
import {
  accountCodeSchema,
  choice,
  dateSchema,
  day,
  issueOf,
  packageIdSchema,
  pageSchema,
  shaped,
  searchSchema,
  timestampSchema,
  words,
} from './fields.ts';
import { financeMessages, says } from './messages.ts';

const keysOf = <T extends object>(record: T) =>
  Object.keys(record) as [keyof T & string, ...(keyof T & string)[]];

/** The console page a package sends a member back to, inside the funder's address. */
export const ACCOUNTS_CONNECTED_PATH = '/payments/accounts/connected';

export const ACCOUNTS_PAGE_SIZE = 50;
/** The most records one press of Send takes. */
export const MAX_SEND = 200;

interface AccountsPackage {
  readonly label: string;
  readonly accountLabel: string;
  readonly secretLabel: string;
  /** What the user the app signs in as is called, where the package asks for one. */
  readonly userLabel: string;
  readonly about: string;
  /** Whether Fairfold keeps a client ID and secret for it. */
  readonly credentials: boolean;
  /** Whether a member also signs in to the package itself, and comes back. */
  readonly signsIn: boolean;
  /** Whether everything goes as debits and credits, which settle nothing. */
  readonly journals: boolean;
  /** Whether a member imports a file into it, so it is asked nothing. */
  readonly file: boolean;
  /** Whether a record may arrive as a draft. */
  readonly drafts: boolean;
  /** Whether it takes only the currency its accounts are kept in. */
  readonly oneCurrency: boolean;
  /** Whether its accounts go by a code people know, and not by an id of its own. */
  readonly codes: boolean;
  /** Whether a member chooses the journal its entries go in. */
  readonly picksJournal: boolean;
  /** What the package calls a category. */
  readonly categoryLabel: string;
}

/**
 * The accounts packages Fairfold can link to. Adding one adds its entry here
 * and its adapter in the server.
 */
export const accountsPackages = {
  xero: {
    label: 'Xero',
    accountLabel: 'Client ID',
    secretLabel: 'Client secret',
    userLabel: '',
    about:
      'In Xero, someone who looks after your organisation makes an app for Fairfold and gives you its client ID and secret. The admin guide says which permissions it needs.',
    credentials: true,
    signsIn: false,
    journals: false,
    file: false,
    drafts: true,
    oneCurrency: false,
    codes: true,
    picksJournal: false,
    categoryLabel: 'Tracking category',
  },
  quickbooks: {
    label: 'QuickBooks Online',
    accountLabel: 'Client ID',
    secretLabel: 'Client secret',
    userLabel: '',
    about:
      'On Intuit’s developer site, someone who looks after your organisation makes an app for Fairfold and gives you its client ID and secret. You then sign in to QuickBooks and choose your company.',
    credentials: true,
    signsIn: true,
    journals: false,
    file: false,
    drafts: false,
    oneCurrency: true,
    codes: false,
    picksJournal: false,
    categoryLabel: 'Category',
  },
  intacct: {
    label: 'Sage Intacct',
    accountLabel: 'Client ID',
    secretLabel: 'Client secret',
    userLabel: 'Signs in as',
    about:
      'Your Sage administrator registers an app for Fairfold and gives you its client ID and secret, and the user it signs in as. They need a Web Services developer licence from Sage. Everything goes to your general ledger as journal entries.',
    credentials: true,
    signsIn: false,
    journals: true,
    file: false,
    drafts: true,
    oneCurrency: true,
    codes: true,
    picksJournal: true,
    categoryLabel: 'Dimension',
  },
  file: {
    label: 'A file to import',
    accountLabel: '',
    secretLabel: '',
    userLabel: '',
    about:
      'For any other package. Fairfold makes a file of journals laid out the way your package wants it, and you import it.',
    credentials: false,
    signsIn: false,
    journals: true,
    file: true,
    drafts: false,
    oneCurrency: true,
    codes: true,
    picksJournal: false,
    categoryLabel: 'Category',
  },
  practice: {
    label: 'Practice accounts',
    accountLabel: '',
    secretLabel: '',
    userLabel: '',
    about:
      'Try the link out with made-up accounts before you connect your own. Nothing leaves Fairfold.',
    credentials: false,
    signsIn: false,
    journals: false,
    file: false,
    drafts: true,
    oneCurrency: false,
    codes: true,
    picksJournal: false,
    categoryLabel: 'Tracking category',
  },
} as const satisfies Record<string, AccountsPackage>;

export type AccountsPackageKey = keyof typeof accountsPackages;

export const accountsPackageKeys = keysOf(accountsPackages);

/** What an organisation may choose to send. */
export const accountsSends = {
  awards: {
    label: 'Awards made',
    about:
      'A journal for each award when the applicant is told, and another if what you owe on it changes. Payments are then taken off what you owe.',
  },
  payments: { label: 'Payments', about: 'What you pay grantees and other payees.' },
  returns: { label: 'Payments sent back', about: 'A payment the bank could not make.' },
  repayments: { label: 'Money paid back', about: 'What grantees pay back on a grant.' },
  owed: {
    label: 'Money owed to you',
    about: 'An invoice for each amount owed back to you, and each payment that comes in for it.',
  },
  income: {
    label: 'Donations and Gift Aid',
    about:
      'Each sum that reached your bank for the gifts in Fundraising, split between your funds, with payment fees and refunds shown apart. Donors are never named.',
  },
} as const;

export type AccountsSend = keyof typeof accountsSends;

export const paymentsAs = {
  spend: {
    label: 'As money spent, once it is paid',
    about: 'One entry for each payment, on the day your bank paid it.',
  },
  bill: {
    label: 'As a bill first, then as paid',
    about: 'A bill when a payment is asked for, and a payment against it when your bank pays.',
  },
} as const;

export type PaymentsAs = keyof typeof paymentsAs;

export const arriveAs = {
  draft: {
    label: 'As drafts',
    about: 'Someone approves each journal, bill and invoice in your accounts package.',
  },
  approved: {
    label: 'Ready to use',
    about: 'They count in your accounts as soon as they arrive.',
  },
} as const;

export type ArriveAs = keyof typeof arriveAs;

/** The accounts a record goes to where its programme, fund or kind names no other. */
export const accountsPurposes = {
  grants: {
    label: 'Grants awarded',
    about: 'The cost of grants, for a programme or fund with no account of its own.',
  },
  work: {
    label: 'Work you run yourselves',
    about: 'Payments to suppliers on your own projects, for a fund with no account of its own.',
  },
  payable: { label: 'Grants payable', about: 'What you have awarded and not yet paid.' },
  bank: {
    label: 'Bank account',
    about: 'The account payments are made from and money comes in to.',
  },
  returned: {
    label: 'Money paid back',
    about: 'Where money that comes back goes. Leave it empty to take it off the cost of the grant.',
  },
  receivable: {
    label: 'Money owed to you',
    about: 'What others owe you, until it comes in.',
  },
  donations: {
    label: 'Donations',
    about: 'Gifts, less any paid back, for a fund with no income account of its own.',
  },
  gift_aid: {
    label: 'Gift Aid',
    about: 'What HMRC pays on gifts, for a fund with no income account of its own.',
  },
  fees: {
    label: 'Payment fees',
    about: 'What payment services keep back before they pay you.',
  },
} as const;

export type AccountsPurpose = keyof typeof accountsPurposes;

/** The purposes a package needs an account for. Only journals say where money owed to you is kept: an invoice says it by itself. */
export const purposesOf = (key: AccountsPackageKey): AccountsPurpose[] =>
  keysOf(accountsPurposes).filter(
    (purpose) => purpose !== 'receivable' || accountsPackages[key].journals,
  );

/** Where the link stands. */
export const accountsLinkStatuses = {
  new: 'Connecting',
  working: 'Working',
  stopped: 'Stopped',
  ended: 'Ended',
} as const;

export type AccountsLinkStatus = keyof typeof accountsLinkStatuses;

/** What can go wrong between Fairfold and the package, with what to do about it. */
export const accountsProblems = {
  signed_out:
    'Your accounts package did not accept the client ID and secret. Check them, then enter them again.',
  not_allowed:
    'Your accounts package does not let this link do that. Check the permissions the app was given.',
  unreachable: 'Your accounts package could not be reached. Try again in a few minutes.',
  busy: 'Your accounts package asked us to wait. Sending carries on by itself.',
  package_failed: 'Your accounts package had a problem of its own. Try again in a few minutes.',
  no_secret:
    'This server can no longer open the client secret. Enter the client ID and secret again.',
  refused: 'Your accounts package refused this record.',
  waits_for_approval:
    'The bill or invoice this settles is still waiting for approval in your accounts package. Approve it there, then try again.',
  settled_gone:
    'The bill or invoice this settles has been removed from your accounts package. Record the payment there by hand and leave this out.',
  no_payee:
    'The person this is for has been erased, so there is no name to send. Record it in your accounts package by hand and leave this out.',
  no_bank: 'Choose the bank account for the link, then try again.',
  no_journal: 'Choose the journal for the link, then try again.',
  sign_in_again:
    'Your accounts package no longer accepts this sign-in. Sign in to it again to carry on.',
  other: 'Something went wrong. Try again.',
} as const;

export type AccountsProblem = keyof typeof accountsProblems;

export const isAccountsProblem = (code: string): code is AccountsProblem =>
  Object.hasOwn(accountsProblems, code);

const credentials = {
  accountName: shaped(/^[A-Za-z0-9._@:-]{1,200}$/, financeMessages.accountsName),
  secret: shaped(/^[\x21-\x7e]{1,1000}$/, financeMessages.accountsSecret),
};

/** A user, the company it belongs to and, where there are several, the entity it works in. */
const signInAs = shaped(
  /^[!-{}~]{1,100}@[A-Za-z0-9._-]{1,100}(?:\|[!-~]{1,100})?$/,
  financeMessages.accountsSignInAs,
);

export const accountsLinkInputSchema = z.discriminatedUnion('package', [
  z.strictObject({
    package: z.literal('xero'),
    ...credentials,
    startOn: day(financeMessages.accountsStart),
  }),
  z.strictObject({
    package: z.literal('quickbooks'),
    ...credentials,
    /** Whether it is one of Intuit's test companies. */
    testCompany: z.boolean(),
    startOn: day(financeMessages.accountsStart),
  }),
  z.strictObject({
    package: z.literal('intacct'),
    ...credentials,
    signInAs,
    /** The currency the accounts are kept in, which Sage Intacct does not tell an app. */
    currency: currencySchema,
    startOn: day(financeMessages.accountsStart),
  }),
  z.strictObject({
    package: z.literal('file'),
    /** The currency the accounts are kept in. */
    currency: currencySchema,
    /** The layout to start from. */
    layout: choice(fileStartKeys, financeMessages.fileStart),
    startOn: day(financeMessages.accountsStart),
  }),
  z.strictObject({ package: z.literal('practice'), startOn: day(financeMessages.accountsStart) }),
]);

export type AccountsLinkInput = z.infer<typeof accountsLinkInputSchema>;

export const accountsCredentialsSchema = z.strictObject({
  ...credentials,
  /** For a package whose app signs in as one of its users. */
  signInAs: signInAs.nullable().default(null),
});

export type AccountsCredentials = z.infer<typeof accountsCredentialsSchema>;

/** Where to send a member who signs in to the package itself. */
export const accountsSignInSchema = z.object({ address: z.url() });

export type AccountsSignIn = z.infer<typeof accountsSignInSchema>;

/** What the package sends the member back with. */
export const accountsSignInAnswerSchema = z.strictObject({
  code: shaped(/^[!-~]{1,2000}$/, financeMessages.accountsReturn),
  state: shaped(/^[A-Za-z0-9._-]{1,2000}$/, financeMessages.accountsReturn),
  companyId: shaped(/^[0-9]{1,30}$/, financeMessages.accountsReturn),
});

export type AccountsSignInAnswer = z.infer<typeof accountsSignInAnswerSchema>;

/** The address the package sends them back to, which says either that, or why not. */
export const accountsReturnSchema = z.union([
  z
    .object({
      code: accountsSignInAnswerSchema.shape.code,
      state: accountsSignInAnswerSchema.shape.state,
      realmId: accountsSignInAnswerSchema.shape.companyId,
    })
    .transform(({ realmId, ...rest }): AccountsSignInAnswer => ({ ...rest, companyId: realmId })),
  z.object({ error: z.string().min(1).max(200) }),
]);

export const accountsLinkSettingsSchema = z
  .strictObject({
    startOn: day(financeMessages.accountsStart),
    sends: z
      .array(choice(keysOf(accountsSends), financeMessages.accountsSends))
      .max(keysOf(accountsSends).length)
      .refine((sends) => new Set(sends).size === sends.length, says(financeMessages.accountsSends)),
    paymentsAs: choice(keysOf(paymentsAs), financeMessages.accountsAs),
    arriveAs: choice(keysOf(arriveAs), financeMessages.accountsAs),
    accounts: z.strictObject({
      grants: accountCodeSchema.nullable(),
      work: accountCodeSchema.nullable(),
      payable: accountCodeSchema.nullable(),
      bank: accountCodeSchema.nullable(),
      returned: accountCodeSchema.nullable(),
      receivable: accountCodeSchema.nullable(),
      donations: accountCodeSchema.nullable(),
      gift_aid: accountCodeSchema.nullable(),
      fees: accountCodeSchema.nullable(),
    }),
    /** Whom gifts are shown from in the accounts, which are never told who gave. */
    donorsName: words(200, financeMessages.accountsDonors),
    programmeCategoryId: packageIdSchema.nullable(),
    fundCategoryId: packageIdSchema.nullable(),
    /** The journal its entries go in, for a package that asks for one. */
    journalId: accountCodeSchema.nullable().default(null),
  })
  .superRefine(({ programmeCategoryId, fundCategoryId }, ctx) => {
    if (programmeCategoryId !== null && programmeCategoryId === fundCategoryId) {
      ctx.addIssue({
        code: 'custom',
        path: ['fundCategoryId'],
        ...issueOf(financeMessages.accountsCategories),
      });
    }
  });

export type AccountsLinkSettings = z.infer<typeof accountsLinkSettingsSchema>;

export const accountsLinkSchema = z.object({
  id: idSchema,
  package: z.enum(accountsPackageKeys),
  /** The client id or its like, which is no secret. */
  accountName: z.string().nullable(),
  signInAs: z.string().nullable(),
  testCompany: z.boolean(),
  /** Whether it holds a member's sign-in, for a package that needs one. */
  signedIn: z.boolean(),
  organisationName: z.string().nullable(),
  organisationCurrency: z.string().nullable(),
  status: z.enum(keysOf(accountsLinkStatuses)),
  problem: z.enum(keysOf(accountsProblems)).nullable(),
  refreshedAt: timestampSchema.nullable(),
  checkedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  /** When a member last changed each part. The worker, reading the package again, moves none of them. */
  settingsUpdatedAt: timestampSchema,
  credentialsUpdatedAt: timestampSchema,
  layoutUpdatedAt: timestampSchema,
  settings: accountsLinkSettingsSchema,
  /** The columns of the file, for the package that is one. */
  layout: fileLayoutSchema.nullable(),
});

export type AccountsLink = z.infer<typeof accountsLinkSchema>;

/** What still has to be chosen before anything can be sent. */
export const accountsSteps = {
  sign_in: 'Sign in to your accounts package.',
  codes: 'Enter your account codes.',
  grants_account: 'Choose the account for grants awarded.',
  payable_account: 'Choose the account for grants payable.',
  bank_account: 'Choose the bank account.',
  receivable_account: 'Choose the account for money owed to you.',
  journal: 'Choose the journal entries go in.',
  donations_account: 'Choose the account for donations.',
  sends: 'Choose what to send.',
} as const;

export type AccountsStep = keyof typeof accountsSteps;

export const accountsOverviewSchema = z.object({
  /** The open link, if there is one. */
  link: accountsLinkSchema.nullable(),
  /** Whether this server can keep a package's credentials. */
  canKeepCredentials: z.boolean(),
  /** The organisation's own currencies, its base currency first. */
  currencies: z.array(currencySchema),
  steps: z.array(z.enum(keysOf(accountsSteps))),
  /** Where a package that a member signs in to sends them back. */
  returnTo: z.url(),
  counts: z.object({
    ready: z.int(),
    /** Ready but for something to put right first. */
    held: z.int(),
    waiting: z.int(),
    failed: z.int(),
    sent: z.int(),
    leftOut: z.int(),
    differs: z.int(),
    /** Files made that nobody has said were imported. */
    files: z.int(),
  }),
  /** Programmes, funds and kinds of money owed with no account or category of their own. */
  unmapped: z.int(),
  /**
   * With no link open, what was sent through links that ended, which a new
   * one knows nothing of. Practice and test companies do not count.
   */
  before: z.object({ sent: z.int(), lastDated: dateSchema }).nullable(),
});

export type AccountsOverview = z.infer<typeof accountsOverviewSchema>;

const itemSchema = z.object({
  id: z.string(),
  name: z.string(),
  class: z.string().nullable(),
  /** The code of an option entered by hand. Every other item goes by its id. */
  code: z.string().nullable(),
});

export type AccountsItem = z.infer<typeof itemSchema>;

export const mappingSubjects = {
  programme: 'Programme',
  fund: 'Fund',
  owed_kind: 'Kind of money owed',
} as const;

export type MappingSubject = keyof typeof mappingSubjects;

export const accountsChoicesSchema = z.object({
  /** When the accounts and categories were last read or entered. */
  updatedAt: timestampSchema,
  accounts: z.array(itemSchema),
  banks: z.array(itemSchema),
  /** The journals an entry may go in, where the package asks which. */
  journals: z.array(itemSchema),
  categories: z.array(itemSchema.extend({ options: z.array(itemSchema) })),
  mappings: z.array(
    z.object({
      subject: z.enum(keysOf(mappingSubjects)),
      key: z.string(),
      name: z.string(),
      /** Its own code in Fairfold, where it has one. */
      code: z.string().nullable(),
      accountCode: z.string().nullable(),
      /** Where a fund's income goes. Null for anything else. */
      incomeAccountCode: z.string().nullable(),
      optionId: z.string().nullable(),
      /** When it was last matched; the start of 1970 where it is matched to nothing. */
      updatedAt: timestampSchema,
    }),
  ),
});

export type AccountsChoices = z.infer<typeof accountsChoicesSchema>;

export const accountsMappingInputSchema = z.strictObject({
  subject: choice(keysOf(mappingSubjects), financeMessages.accountsSubject),
  key: shaped(/^[a-z0-9][a-z0-9_-]{1,39}$/, financeMessages.accountsSubject),
  accountCode: accountCodeSchema.nullable(),
  incomeAccountCode: accountCodeSchema.nullable(),
  optionId: packageIdSchema.nullable(),
});

export type AccountsMappingInput = z.infer<typeof accountsMappingInputSchema>;

/** What a record is. */
export const accountsKinds = {
  award: 'Award',
  bill: 'Bill',
  payment: 'Payment',
  return: 'Payment sent back',
  repayment: 'Money paid back',
  owed: 'Money owed',
  owed_receipt: 'Money received',
  income: 'Income',
  income_back: 'Income paid back',
  income_even: 'Income used up by refunds and fees',
} as const;

export type AccountsKind = keyof typeof accountsKinds;

/** The kinds a package gets as a journal, whatever else it takes. Every other kind is a bill, an invoice or an entry at the bank. */
export const isJournalKind = (kind: AccountsKind): boolean =>
  kind === 'award' || kind === 'income_even';

/** Why a record cannot go yet. */
export const accountsHolds = {
  no_account: 'No account is chosen for its programme, its fund or what it pays for.',
  no_payable: 'No account is chosen for grants payable.',
  no_bank: 'No bank account is chosen.',
  no_receivable: 'No account is chosen for money owed to you.',
  no_donations: 'No account is chosen for donations.',
  no_fees: 'No account is chosen for payment fees.',
  gone_account: 'An account it goes to is no longer on your list of codes.',
  no_journal: 'No journal is chosen for its entries.',
  other_currency: 'It is in a currency your accounts are not kept in, so it cannot go as it is.',
  bill_first: 'Send the bill it pays first.',
  invoice_first: 'Send the money owed it settles first.',
} as const;

export type AccountsHold = keyof typeof accountsHolds;

const lineSchema = z.object({
  /** An account's code in the package. */
  account: z.string(),
  accountName: z.string().nullable(),
  /** Whether this is the bank's side of the record. */
  bank: z.boolean(),
  /** On a journal, below nothing is a credit. */
  amountMinor: z.int(),
  about: z.string(),
  /** The names of the options it is coded to, such as a fund's. */
  options: z.array(z.string()),
});

export type AccountsLine = z.infer<typeof lineSchema>;

const what = {
  kind: z.enum(keysOf(accountsKinds)),
  sourceId: idSchema,
  turn: z.int(),
  dated: dateSchema,
  dueOn: dateSchema.nullable(),
  amountMinor: z.int(),
  currency: currencySchema,
  /** The award went down, so this takes money off what was recorded. */
  down: z.boolean(),
  partyName: z.string().nullable(),
  /** What it is for, such as the programme. */
  detail: z.string(),
  path: z.string().nullable(),
};

export const readyRecordSchema = z.object({
  ...what,
  holds: z.array(z.enum(keysOf(accountsHolds))),
  /** Its programme or fund has no category option, where the link sends one. */
  uncoded: z.boolean(),
  lines: z.array(lineSchema),
});

export type ReadyRecord = z.infer<typeof readyRecordSchema>;

export const readyShows = {
  all: 'Everything',
  ready: 'Ready',
  held: 'Needs something first',
} as const;

export type ReadyShow = keyof typeof readyShows;

export const readyQuerySchema = z.strictObject({
  show: z.enum(keysOf(readyShows)).default('all'),
  kind: z.enum(keysOf(accountsKinds)).optional(),
  q: searchSchema,
  page: pageSchema,
});

export type ReadyQuery = z.input<typeof readyQuerySchema>;
export type ReadyFilter = z.output<typeof readyQuerySchema>;

export const readyListSchema = z.object({
  records: z.array(readyRecordSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type ReadyList = z.infer<typeof readyListSchema>;

export const accountsPickSchema = z.strictObject({
  kind: z.enum(keysOf(accountsKinds)),
  sourceId: idSchema,
  turn: z.int().min(1).max(1000),
});

export type AccountsPick = z.infer<typeof accountsPickSchema>;

export const sendInputSchema = z.strictObject({
  records: z
    .array(accountsPickSchema)
    .min(1, says(financeMessages.accountsRecords))
    .max(MAX_SEND, says(financeMessages.accountsRecords)),
});

export type SendInput = z.infer<typeof sendInputSchema>;

export const sendAnswerSchema = z.object({
  /** How many are on their way. */
  queued: z.int(),
  /** How many were not: they changed, went already or need something first. */
  skipped: z.int(),
});

export type SendAnswer = z.infer<typeof sendAnswerSchema>;

export const leaveOutInputSchema = sendInputSchema.extend({
  reason: words(1000, financeMessages.accountsReason),
});

export type LeaveOutInput = z.infer<typeof leaveOutInputSchema>;

export const recordStatuses = {
  waiting: 'On its way',
  sent: 'Sent',
  failed: 'Refused',
  left_out: 'Left out',
} as const;

export type RecordStatus = keyof typeof recordStatuses;

/** What the accounts package says about a record, in Fairfold's words. */
export const ledgerStatuses = {
  draft: 'Draft',
  awaiting_approval: 'Waiting for approval',
  approved: 'Approved',
  paid: 'Paid',
  reconciled: 'Matched to the bank',
  voided: 'Voided',
  missing: 'Not found',
} as const;

export type LedgerStatus = keyof typeof ledgerStatuses;

/** Where Fairfold and the package now disagree, for a member to settle. */
export const accountsDifferences = {
  paid_there:
    'Your accounts say this bill is paid, and Fairfold has no payment for it. Check which is right.',
  voided_there: 'This was voided or removed in your accounts, and it still stands in Fairfold.',
  gone_here:
    'This was taken back in Fairfold after it was sent. Void or reverse it in your accounts.',
  written_off_here:
    'This was written off in Fairfold, and is still open in your accounts. Write it off there.',
  changed_here: 'This changed in Fairfold after it was sent. Correct it in your accounts.',
  back_here:
    'This stands in Fairfold again after your accounts were corrected for it. Undo that correction there.',
} as const;

export type AccountsDifference = keyof typeof accountsDifferences;

export const accountsRecordSchema = z.object({
  id: idSchema,
  ...what,
  number: z.string(),
  status: z.enum(keysOf(recordStatuses)),
  reason: z.string(),
  problem: z.enum(keysOf(accountsProblems)).nullable(),
  /** The package's own words for what is wrong. */
  problemDetail: z.string().nullable(),
  ledgerStatus: z.enum(keysOf(ledgerStatuses)).nullable(),
  ledgerPaidOn: dateSchema.nullable(),
  difference: z.enum(keysOf(accountsDifferences)).nullable(),
  sentAt: timestampSchema.nullable(),
  checkedAt: timestampSchema.nullable(),
  /** The file it is in, where the package takes one. */
  file: z.object({ id: idSchema, number: z.int() }).nullable(),
  /** When a member said that a difference was put right in the accounts. */
  putRightAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
});

export type AccountsRecord = z.infer<typeof accountsRecordSchema>;

/** The reference a record's payment has on a bank statement, or null for a record of anything else. */
export const recordBankReference = ({
  kind,
  sourceId,
}: Pick<AccountsRecord, 'kind' | 'sourceId'>): string | null =>
  kind === 'bill' || kind === 'payment' || kind === 'return' ? bankReferenceOf(sourceId) : null;

export const recordShows = {
  all: 'Everything',
  waiting: 'On its way',
  failed: 'Refused',
  differs: 'Different in your accounts',
  sent: 'Sent',
  left_out: 'Left out',
} as const;

export type RecordShow = keyof typeof recordShows;

export const accountsRecordQuerySchema = z.strictObject({
  show: z.enum(keysOf(recordShows)).default('all'),
  kind: z.enum(keysOf(accountsKinds)).optional(),
  /** The records of one file. */
  file: idSchema.optional(),
  q: searchSchema,
  page: pageSchema,
});

export type AccountsRecordQuery = z.input<typeof accountsRecordQuerySchema>;
export type AccountsRecordFilter = z.output<typeof accountsRecordQuerySchema>;

export const accountsRecordListSchema = z.object({
  records: z.array(accountsRecordSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type AccountsRecordList = z.infer<typeof accountsRecordListSchema>;

/** What some income comes to, money in above nothing. */
const incomeSumsSchema = z.object({
  dated: dateSchema,
  currency: currencySchema,
  /** Each fund's part. The id is null where nobody chose one, and the name where it cannot be read. */
  funds: z.array(
    z.object({ id: idSchema.nullable(), name: z.string().nullable(), amountMinor: z.int() }),
  ),
});

export const accountsRecordDetailSchema = accountsRecordSchema.extend({
  package: z.enum(accountsPackageKeys),
  lines: z.array(lineSchema),
  /** For income that changed after it was sent: what your accounts have, and what it comes to now. */
  change: z.object({ was: incomeSumsSchema, now: incomeSumsSchema }).nullable(),
  attempts: z.int(),
  sentBy: z.string().nullable(),
  /** The record in the package's own site, where it has an address. */
  link: z.url().nullable(),
  /** The bill or invoice it settles. */
  settles: z.object({ id: idSchema, number: z.string() }).nullable(),
  settledBy: z.array(z.object({ id: idSchema, number: z.string(), dated: dateSchema })),
});

export type AccountsRecordDetail = z.infer<typeof accountsRecordDetailSchema>;
