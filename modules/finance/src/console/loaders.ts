// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API and asks of it. Defined once, here, so
// useLoad reads again only when the page asks it to.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import type { rejectionReasons } from '@pixel-scientists/domain/workflow';
import { keepingOthers, type OpenedAt } from '@pixel-scientists/ui/tool';

import {
  accountsFileQuerySchema,
  accountsRecordQuerySchema,
  financeRoutes as routes,
  owedListQuerySchema,
  owedSettingsSchema,
  readyQuerySchema,
} from '../contracts/index.ts';
import { shift } from './PaymentsOverview.tsx';
import type {
  AccountsCodes,
  AccountsCredentials,
  AccountsFileInput,
  AccountsLinkInput,
  AccountsLinkSettings,
  AccountsMappingInput,
  AccountsPick,
  AccountsSignInAnswer,
  BankDetailsInput,
  BankMatches,
  BankQuery,
  CloseReason,
  FileLayout,
  PaymentLedgerQuery,
  LedgerExportQuery,
  LedgerLayout,
  OwedChange,
  OwedChaseNote,
  OwedChoicesQuery,
  OwedInput,
  OwedPlanInput,
  OwedReceiptInput,
  OwedReminder,
  OwedSettingsInput,
  PaymentRunInput,
  PaymentRunQuery,
  ReferenceSubject,
  ReturnInput,
  SavedOwedSettings,
  VerificationMethod,
} from '../contracts/index.ts';

export type RunRejection = (typeof rejectionReasons)[number];

/** A page of the runs, newest first, for the filter given (#276). */
export const loadRuns = (query: PaymentRunQuery) => call(routes.listPaymentRuns, { query });

/**
 * The payments waiting for a run, the first page of runs, and for the figures
 * the runs not yet paid and the totals of those the bank paid in the year to
 * `today`, the organisation's day.
 */
export async function loadPayments(today: string) {
  // The two tools beside payment runs only add a line or two here, so one
  // that cannot be read is left out and never stops the page.
  const beside = <T>(read: Promise<T>): Promise<T | null> => read.catch(() => null);
  const [runs, open, paid, waiting, owed, accounts] = await Promise.all([
    loadRuns({}),
    loadRuns({ status: 'open' }),
    loadRuns({ status: 'paid', paidFrom: shift(today, -365) }),
    loadWaiting(),
    beside(call(routes.getOwedOverview, {})),
    beside(call(routes.getAccountsOverview, {})),
  ]);
  return { runs, open: open.runs, paid: paid.totals, ...waiting, owed, accounts };
}

/**
 * The payments waiting for a run, soonest due first. Where there are more
 * than a list holds, `totals` counts every one, so no figure on the page is
 * added up from part of the list.
 */
export async function loadWaiting() {
  const { requests, totals } = await call(routes.listPaymentRequests, {
    query: { status: 'waiting' },
  });
  return { requests, totals: totals ?? null };
}

export const loadLedger = (query: PaymentLedgerQuery) => call(routes.listPaymentLedger, { query });

export const loadBank = (query: BankQuery) => call(routes.getBank, { query });
/** The last 90 days, which the page opens with. */
export const loadRecentBank = () => loadBank({});
export const matchBankLines = (body: BankMatches, options: { readonly idempotencyKey: string }) =>
  call(routes.matchBankLines, { body }, options);
export const undoBankLine = (lineId: string) =>
  call(routes.unmatchBankLine, { params: { lineId } });

export const loadRun = (runId: string) => call(routes.getPaymentRun, { params: { runId } });
export const loadPayees = () => call(routes.listPayees, {});
export const loadBankDetails = (partyId: string) =>
  call(routes.listBankDetails, { params: { partyId } });

export const makeRun = (body: PaymentRunInput) => call(routes.createPaymentRun, { body });
export const submitRun = (runId: string) => call(routes.submitPaymentRun, { params: { runId } });
export const approveRun = (runId: string) => call(routes.approvePaymentRun, { params: { runId } });
export const rejectRun = (runId: string, reasonCode: RunRejection) =>
  call(routes.rejectPaymentRun, { params: { runId }, body: { reasonCode } });
export const releaseRun = (runId: string) => call(routes.releasePaymentRun, { params: { runId } });
export const markRunPaid = (runId: string, paidOn: string) =>
  call(routes.markPaymentRunPaid, { params: { runId }, body: { paidOn } });
export const cancelRun = (runId: string) => call(routes.cancelPaymentRun, { params: { runId } });
export const leaveOutOfRun = (runId: string, requestId: string) =>
  call(routes.leaveOutOfPaymentRun, { params: { runId, requestId } });
export const cancelRequest = (requestId: string) =>
  call(routes.cancelPaymentRequest, { params: { requestId } });
export const returnRequest = (requestId: string, body: ReturnInput) =>
  call(routes.returnPaymentRequest, { params: { requestId }, body });
export const undoReturn = (requestId: string) =>
  call(routes.undoPaymentReturn, { params: { requestId } });

export const proposeDetails = (partyId: string, body: BankDetailsInput) =>
  call(routes.proposeBankDetails, { params: { partyId }, body });
export const approveDetails = (versionId: string, method: VerificationMethod) =>
  call(routes.approveBankDetails, { params: { versionId }, body: { method } });
export const rejectDetails = (versionId: string, reason: CloseReason) =>
  call(routes.rejectBankDetails, { params: { versionId }, body: { reason } });
export const withdrawDetails = (versionId: string, reason: CloseReason) =>
  call(routes.withdrawBankDetails, { params: { versionId }, body: { reason } });
export const stopDetails = (versionId: string, reason: CloseReason) =>
  call(routes.stopBankDetails, { params: { versionId }, body: { reason } });
export const revealDetails = (versionId: string) =>
  call(routes.revealBankDetails, { params: { versionId } });

export const loadPayeeReference = (partyId: string) =>
  call(routes.getPayeeReference, { params: { partyId } });
export const saveReference = (
  subject: ReferenceSubject,
  subjectId: string,
  reference: string | null,
  options: OpenedAt,
) =>
  subject === 'payee'
    ? call(
        routes.setPayeeReference,
        { params: { partyId: subjectId }, body: { reference } },
        options,
      )
    : call(
        routes.setPaymentReference,
        { params: { requestId: subjectId }, body: { reference } },
        options,
      );
export const loadLedgerLayout = () => call(routes.getLedgerLayout, {});
export const saveLedgerLayout = (body: LedgerLayout, options: OpenedAt) =>
  call(routes.setLedgerLayout, { body }, options);
export const exportTheLedger = (query: LedgerExportQuery) => call(routes.exportLedger, { query });

/** The address's search as a query, or none where someone edited it into something else. */
function queryFrom<T>(
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  search: string,
): T | Record<string, never> {
  const parsed = schema.safeParse(Object.fromEntries(new URLSearchParams(search)));
  return parsed.success ? parsed.data : {};
}

export const loadOwedSettings = () => call(routes.getOwedSettings, {});
/** Changes the parts given, and keeps what a colleague has changed since `settings` was read. */
export const saveOwedSettings = keepingOthers<SavedOwedSettings, OwedSettingsInput>({
  load: loadOwedSettings,
  input: (settings) => owedSettingsSchema.parse(settings),
  send: (body, options) => call(routes.setOwedSettings, { body }, options),
});

export async function loadOwedList(search: string) {
  const [overview, list, { kinds }] = await Promise.all([
    call(routes.getOwedOverview, {}),
    call(routes.listOwed, { query: queryFrom(owedListQuerySchema, search) }),
    loadOwedSettings(),
  ]);
  return { overview, list, kinds };
}

/** All that is owed, or was, on one grant. */
export const loadOwedOnGrant = (grant: string) =>
  call(routes.listOwed, { query: { grant, show: 'all' } });

export const loadOwedChoices = (query: OwedChoicesQuery) => call(routes.getOwedChoices, { query });

/** The form to record money owed, opened from a grant or from nothing. */
export async function loadOwedForm(grant: string) {
  const [choices, { kinds }] = await Promise.all([
    loadOwedChoices(grant === '' ? {} : { grant }),
    loadOwedSettings(),
  ]);
  return { choices, kinds: kinds.filter((kind) => !kind.archived) };
}

const owed = (owedId: string) => ({ params: { owedId } });
const writeOff = (owedId: string, writeOffId: string) => ({ params: { owedId, writeOffId } });

export async function loadOwed(owedId: string) {
  const [detail, { kinds }] = await Promise.all([
    call(routes.getOwed, owed(owedId)),
    loadOwedSettings(),
  ]);
  return { detail, kinds };
}

export const loadOwedHistory = (owedId: string, query: RecordHistoryQuery) =>
  call(routes.getOwedHistory, { ...owed(owedId), query });
export const addOwed = (body: OwedInput) => call(routes.createOwed, { body });
export const changeOwed = (owedId: string, body: OwedChange, options: OpenedAt) =>
  call(routes.changeOwed, { ...owed(owedId), body }, options);
export const planOwed = (owedId: string, body: OwedPlanInput) =>
  call(routes.planOwed, { ...owed(owedId), body });
export const receiveOwed = (owedId: string, body: OwedReceiptInput) =>
  call(routes.receiveOwed, { ...owed(owedId), body });
export const voidReceipt = (owedId: string, receiptId: string) =>
  call(routes.voidOwedReceipt, { params: { owedId, receiptId } });
export const noteChase = (owedId: string, body: OwedChaseNote) =>
  call(routes.noteOwedChase, { ...owed(owedId), body });
export const loadReminderChoices = (owedId: string) =>
  call(routes.getOwedReminderChoices, owed(owedId));
export const sendReminder = (owedId: string, body: OwedReminder) =>
  call(routes.sendOwedReminder, { ...owed(owedId), body });
export const askWriteOff = (owedId: string, reason: string) =>
  call(routes.requestOwedWriteOff, { ...owed(owedId), body: { reason } });
export const approveWriteOff = (owedId: string, writeOffId: string) =>
  call(routes.approveOwedWriteOff, writeOff(owedId, writeOffId));
export const rejectWriteOff = (owedId: string, writeOffId: string, reasonCode: RunRejection) =>
  call(routes.rejectOwedWriteOff, { ...writeOff(owedId, writeOffId), body: { reasonCode } });
export const withdrawWriteOff = (owedId: string, writeOffId: string) =>
  call(routes.withdrawOwedWriteOff, writeOff(owedId, writeOffId));
export const cancelOwed = (owedId: string, reason: string) =>
  call(routes.cancelOwed, { ...owed(owedId), body: { reason } });
export const reopenOwed = (owedId: string) => call(routes.reopenOwed, owed(owedId));

export const loadAccounts = () => call(routes.getAccountsOverview, {});
export const linkAccounts = (body: AccountsLinkInput) => call(routes.createAccountsLink, { body });
export const saveCredentials = (body: AccountsCredentials, options: OpenedAt) =>
  call(routes.setAccountsCredentials, { body }, options);
export const startSignIn = () => call(routes.startAccountsSignIn, {});
export const finishSignIn = (body: AccountsSignInAnswer) =>
  call(routes.finishAccountsSignIn, { body });
/** With the time of the settings, which is not the time of the rest of the link. */
export async function saveAccountsSettings(body: AccountsLinkSettings, options: OpenedAt) {
  const overview = await call(routes.setAccountsSettings, { body }, options);
  return { overview, updatedAt: overview.link?.settingsUpdatedAt ?? null };
}
export const endAccounts = () => call(routes.endAccountsLink, {});
export const refreshAccounts = () => call(routes.refreshAccountsLink, {});
export const saveMapping = (body: AccountsMappingInput, options: OpenedAt) =>
  call(routes.setAccountsMapping, { body }, options);

/** The link and, once there is one, what it can be set to. */
export async function loadAccountsSettings() {
  const overview = await loadAccounts();
  return {
    overview,
    choices: overview.link === null ? null : await call(routes.getAccountsChoices, {}),
  };
}

export const loadReady = (search: string) =>
  call(routes.listAccountsReady, { query: queryFrom(readyQuerySchema, search) });
export const sendRecords = (records: AccountsPick[]) =>
  call(routes.sendAccountsRecords, { body: { records } });
export const leaveOutRecords = (records: AccountsPick[], reason: string) =>
  call(routes.leaveOutAccountsRecords, { body: { records, reason } });

/** The records sent. The page is asked for the link too, so it can say when there is none. */
export async function loadAccountsRecords(search: string) {
  const overview = await loadAccounts();
  return {
    overview,
    list:
      overview.link === null
        ? null
        : await call(routes.listAccountsRecords, {
            query: queryFrom(accountsRecordQuerySchema, search),
          }),
  };
}

const accountsRecord = (recordId: string) => ({ params: { recordId } });
export const loadAccountsRecord = (recordId: string) =>
  call(routes.getAccountsRecord, accountsRecord(recordId));
export const loadAccountsRecordHistory = (recordId: string, query: RecordHistoryQuery) =>
  call(routes.getAccountsRecordHistory, { ...accountsRecord(recordId), query });
export const retryRecord = (recordId: string) =>
  call(routes.retryAccountsRecord, accountsRecord(recordId));
export const putBackRecord = (recordId: string) =>
  call(routes.putBackAccountsRecord, accountsRecord(recordId));
export const putRightRecord = (recordId: string) =>
  call(routes.putRightAccountsRecord, accountsRecord(recordId));

export const saveAccountsCodes = (body: AccountsCodes, options: OpenedAt) =>
  call(routes.setAccountsCodes, { body }, options);
/** With the time of the layout, which is not the time of the rest of the link. */
export async function saveAccountsLayout(body: FileLayout, options: OpenedAt) {
  const overview = await call(routes.setAccountsLayout, { body }, options);
  return { overview, updatedAt: overview.link?.layoutUpdatedAt ?? null };
}

/** The files made, or null where the link is not to a file. */
export async function loadAccountsFiles(search: string) {
  const overview = await loadAccounts();
  return {
    overview,
    list:
      (overview.link?.layout ?? null) === null
        ? null
        : await call(routes.listAccountsFiles, {
            query: queryFrom(accountsFileQuerySchema, search),
          }),
  };
}
export const makeAccountsFile = (body: AccountsFileInput) =>
  call(routes.makeAccountsFile, { body });

const accountsFile = (fileId: string) => ({ params: { fileId } });
export const loadAccountsFile = (fileId: string) =>
  call(routes.getAccountsFile, accountsFile(fileId));
export const loadAccountsFileText = (fileId: string) =>
  call(routes.getAccountsFileText, accountsFile(fileId));
export const loadAccountsFileHistory = (fileId: string, query: RecordHistoryQuery) =>
  call(routes.getAccountsFileHistory, { ...accountsFile(fileId), query });
export const markFileImported = (fileId: string) =>
  call(routes.importedAccountsFile, accountsFile(fileId));
export const markFileNotImported = (fileId: string) =>
  call(routes.notImportedAccountsFile, accountsFile(fileId));
export const takeBackFile = (fileId: string) =>
  call(routes.takeBackAccountsFile, accountsFile(fileId));
