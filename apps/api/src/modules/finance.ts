// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' composition (ADR 0016, ADR 0052): its routes and audit rules,
// built from the platform's dependencies. Every handler runs in the
// request's transaction, so row-level security keeps each answer in the
// caller's organisation, and the platform has checked the module switch, the
// permission and the step-up window before it runs.
//
// Payments reads no other tool's tables. A payee's name comes through the
// party module's own server: an organisation's name, or a person's.
//
// The bank details keys come from TPS_BANK_DETAILS_SECRET. A server without
// it runs every route, and answers the ones that need a key with what to
// set.

import { randomUUID } from 'node:crypto';

import { financeRoutes } from '@pixel-scientists/finance/contracts';
import {
  accountsCodesChange,
  accountsLinkChange,
  accountsMappingChange,
  financeErasure,
  financeHandlers,
  financeSubjectData,
  financeSubjectRules,
  financeWarehouse,
  owedTasks,
  paymentTasks,
  referenceChange,
} from '@pixel-scientists/finance/server';

import type { ModuleSettings } from '../config.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { memberNames } from '../platform/members/names.ts';
import { membersWith } from '../platform/members.ts';
import { recordTaskRouteList } from '../platform/tasks/index.ts';
import { route } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import { accountsJobs, accountsParts } from './finance-accounts.ts';
import { financeRepoint } from './finance-repoint.ts';
import { organisationName, owedEmailJob, owedGrants, owedPeople } from './finance-owed.ts';
import { grantsLedgerSources } from './grants-payments.ts';
import { bankDetailsVault, sha256, type BankDetailKeys } from './finance-seal.ts';
import { settingsChange } from './last-changes.ts';
import { partyLabels } from './party-labels.ts';
import { sanctionsMatches } from './sanctions-matches.ts';
import type { ModuleFactory } from './types.ts';

/** The keys as the module takes them: each version's secret in the clear, in this process alone. */
function keysOf(settings: ModuleSettings['finance']): BankDetailKeys | undefined {
  if (settings === undefined) return undefined;
  const { current, versions } = settings.bankDetails;
  return {
    current,
    secrets: new Map([...versions].map(([version, secret]) => [version, secret.reveal()])),
  };
}

export const financeComposition: ModuleFactory = (deps) => {
  const { platform, settings, jobs } = deps;
  const keys = keysOf(settings.finance);
  const payments = paymentTasks(partyLabels);
  const owed = owedTasks(partyLabels);
  const handlers = financeHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    vault: keys === undefined ? undefined : bankDetailsVault(keys),
    sha256,
    newId: randomUUID,
    payeeNames: partyLabels,
    ledger: grantsLedgerSources,
    grants: owedGrants,
    people: owedPeople(jobs),
    accounts: accountsParts(deps),
    memberNames,
    membersWith,
    organisationName,
    sanctionsMatches,
  });

  /** A change to money owed asked for twice answers with it as it stands. */
  const owedReplay = {
    replay: ({
      tx,
      context,
      input,
    }: Omit<Parameters<typeof handlers.getOwed>[0], 'input'> & {
      input: { params: { owedId: string } };
    }) => handlers.getOwed({ tx, context, input: { params: { owedId: input.params.owedId } } }),
  };

  return {
    routes: [
      route(financeRoutes.listPayees, handlers.listPayees),
      route(financeRoutes.listBankDetails, handlers.listBankDetails),
      route(
        financeRoutes.getPayeeHistory,
        recordHistory('party.party', 'partyId', { module: 'finance' }),
      ),
      route(financeRoutes.proposeBankDetails, handlers.proposeBankDetails, {
        replay: ({ tx, context, id }) =>
          handlers.getBankDetails({
            tx,
            context,
            input: { params: { versionId: platform.created(id) } },
          }),
      }),
      route(financeRoutes.getBankDetails, handlers.getBankDetails),
      route(financeRoutes.approveBankDetails, handlers.approveBankDetails),
      route(financeRoutes.rejectBankDetails, handlers.rejectBankDetails),
      route(financeRoutes.withdrawBankDetails, handlers.withdrawBankDetails),
      route(financeRoutes.stopBankDetails, handlers.stopBankDetails),
      route(financeRoutes.revealBankDetails, handlers.revealBankDetails),
      route(financeRoutes.listPaymentRequests, handlers.listPaymentRequests),
      route(financeRoutes.listPaymentLedger, handlers.listPaymentLedger),
      route(financeRoutes.cancelPaymentRequest, handlers.cancelPaymentRequest),
      route(financeRoutes.returnPaymentRequest, handlers.returnPaymentRequest),
      route(financeRoutes.undoPaymentReturn, handlers.undoPaymentReturn),
      route(financeRoutes.listPaymentRuns, handlers.listPaymentRuns),
      route(financeRoutes.getPaymentRun, handlers.getPaymentRun),
      route(financeRoutes.getPaymentRunHistory, recordHistory('finance.payment_run', 'runId')),
      route(financeRoutes.createPaymentRun, handlers.createPaymentRun, {
        replay: async ({ tx, context, id }) => ({
          ...(await handlers.getPaymentRun({
            tx,
            context,
            input: { params: { runId: platform.created(id) } },
          })),
          skipped: [],
        }),
      }),
      route(financeRoutes.submitPaymentRun, handlers.submitPaymentRun),
      route(financeRoutes.approvePaymentRun, handlers.approvePaymentRun),
      route(financeRoutes.rejectPaymentRun, handlers.rejectPaymentRun),
      route(financeRoutes.releasePaymentRun, handlers.releasePaymentRun),
      route(financeRoutes.markPaymentRunPaid, handlers.markPaymentRunPaid),
      route(financeRoutes.cancelPaymentRun, handlers.cancelPaymentRun),
      route(financeRoutes.leaveOutOfPaymentRun, handlers.leaveOutOfPaymentRun),
      route(financeRoutes.getBank, handlers.getBank),
      // Matched once: asked again, it answers with what the first ask matched.
      route(financeRoutes.matchBankLines, handlers.matchBankLines, {
        replay: ({ input }) =>
          Promise.resolve({
            lines: input.body.lines.length,
            payments: input.body.lines.reduce((sum, line) => sum + line.requestIds.length, 0),
          }),
      }),
      route(financeRoutes.unmatchBankLine, handlers.unmatchBankLine),
      route(financeRoutes.getPayeeReference, handlers.getPayeeReference),
      route(financeRoutes.setPayeeReference, handlers.setPayeeReference, referenceChange('payee')),
      route(financeRoutes.getPaymentReference, handlers.getPaymentReference),
      route(
        financeRoutes.setPaymentReference,
        handlers.setPaymentReference,
        referenceChange('payment'),
      ),
      route(financeRoutes.getLedgerLayout, handlers.getLedgerLayout),
      route(
        financeRoutes.setLedgerLayout,
        handlers.setLedgerLayout,
        settingsChange('finance.ledger_layout'),
      ),
      route(financeRoutes.exportLedger, handlers.exportLedger),
      ...recordTaskRouteList(
        { list: financeRoutes.listPaymentTasks, add: financeRoutes.addPaymentTask },
        'requestId',
        payments,
      ),
      route(financeRoutes.getOwedOverview, handlers.getOwedOverview),
      route(financeRoutes.getOwedSettings, handlers.getOwedSettings),
      route(
        financeRoutes.setOwedSettings,
        handlers.setOwedSettings,
        settingsChange('finance.owed_settings'),
      ),
      route(financeRoutes.getOwedChoices, handlers.getOwedChoices),
      route(financeRoutes.listOwed, handlers.listOwed),
      route(financeRoutes.createOwed, handlers.createOwed, {
        replay: ({ tx, context, id }) =>
          handlers.getOwed({ tx, context, input: { params: { owedId: platform.created(id) } } }),
      }),
      route(financeRoutes.getOwed, handlers.getOwed),
      route(financeRoutes.changeOwed, handlers.changeOwed, changeOf('finance.owed', 'owedId')),
      route(financeRoutes.getOwedHistory, recordHistory('finance.owed', 'owedId')),
      route(financeRoutes.planOwed, handlers.planOwed, owedReplay),
      route(financeRoutes.receiveOwed, handlers.receiveOwed, owedReplay),
      route(financeRoutes.voidOwedReceipt, handlers.voidOwedReceipt),
      route(financeRoutes.noteOwedChase, handlers.noteOwedChase, owedReplay),
      route(financeRoutes.getOwedReminderChoices, handlers.getOwedReminderChoices),
      route(financeRoutes.sendOwedReminder, handlers.sendOwedReminder, owedReplay),
      route(financeRoutes.requestOwedWriteOff, handlers.requestOwedWriteOff, owedReplay),
      route(financeRoutes.approveOwedWriteOff, handlers.approveOwedWriteOff),
      route(financeRoutes.rejectOwedWriteOff, handlers.rejectOwedWriteOff),
      route(financeRoutes.withdrawOwedWriteOff, handlers.withdrawOwedWriteOff),
      route(financeRoutes.cancelOwed, handlers.cancelOwed),
      route(financeRoutes.reopenOwed, handlers.reopenOwed),
      ...recordTaskRouteList(
        { list: financeRoutes.listOwedTasks, add: financeRoutes.addOwedTask },
        'owedId',
        owed,
      ),
      route(financeRoutes.getAccountsOverview, handlers.getAccountsOverview),
      route(financeRoutes.createAccountsLink, handlers.createAccountsLink, {
        replay: ({ tx, context }) => handlers.getAccountsOverview({ tx, context, input: {} }),
      }),
      route(
        financeRoutes.setAccountsCredentials,
        handlers.setAccountsCredentials,
        accountsLinkChange('credentials'),
      ),
      route(financeRoutes.startAccountsSignIn, handlers.startAccountsSignIn),
      route(financeRoutes.finishAccountsSignIn, handlers.finishAccountsSignIn),
      route(
        financeRoutes.setAccountsSettings,
        handlers.setAccountsSettings,
        accountsLinkChange('settings'),
      ),
      route(financeRoutes.endAccountsLink, handlers.endAccountsLink),
      route(financeRoutes.refreshAccountsLink, handlers.refreshAccountsLink),
      route(financeRoutes.getAccountsChoices, handlers.getAccountsChoices),
      route(financeRoutes.setAccountsMapping, handlers.setAccountsMapping, accountsMappingChange),
      route(financeRoutes.listAccountsReady, handlers.listAccountsReady),
      route(financeRoutes.sendAccountsRecords, handlers.sendAccountsRecords),
      route(financeRoutes.leaveOutAccountsRecords, handlers.leaveOutAccountsRecords),
      route(financeRoutes.listAccountsRecords, handlers.listAccountsRecords),
      route(financeRoutes.getAccountsRecord, handlers.getAccountsRecord),
      route(
        financeRoutes.getAccountsRecordHistory,
        recordHistory('finance.accounts_record', 'recordId'),
      ),
      route(financeRoutes.retryAccountsRecord, handlers.retryAccountsRecord),
      route(financeRoutes.putBackAccountsRecord, handlers.putBackAccountsRecord),
      route(financeRoutes.putRightAccountsRecord, handlers.putRightAccountsRecord),
      // A list of a few thousand codes with their names.
      route(financeRoutes.setAccountsCodes, handlers.setAccountsCodes, {
        bodyLimit: 1_000_000,
        ...accountsCodesChange,
      }),
      route(
        financeRoutes.setAccountsLayout,
        handlers.setAccountsLayout,
        accountsLinkChange('layout'),
      ),
      route(financeRoutes.listAccountsFiles, handlers.listAccountsFiles),
      route(financeRoutes.makeAccountsFile, handlers.makeAccountsFile, {
        replay: ({ tx, context, id }) =>
          handlers.getAccountsFile({
            tx,
            context,
            input: { params: { fileId: platform.created(id) } },
          }),
      }),
      route(financeRoutes.getAccountsFile, handlers.getAccountsFile),
      route(financeRoutes.getAccountsFileText, handlers.getAccountsFileText),
      route(financeRoutes.getAccountsFileHistory, recordHistory('finance.accounts_file', 'fileId')),
      route(financeRoutes.importedAccountsFile, handlers.importedAccountsFile),
      route(financeRoutes.notImportedAccountsFile, handlers.notImportedAccountsFile),
      route(financeRoutes.takeBackAccountsFile, handlers.takeBackAccountsFile),
    ],
    jobs: [owedEmailJob(deps), ...accountsJobs(deps)],
    subjectRules: financeSubjectRules,
    taskOwners: [payments, owed],
    repoints: [financeRepoint],
    warehouse: [financeWarehouse],
    erasure: [financeErasure],
    subjectData: [financeSubjectData],
  };
};
