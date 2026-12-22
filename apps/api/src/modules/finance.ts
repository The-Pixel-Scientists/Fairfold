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
  financeErasure,
  financeHandlers,
  financeSubjectData,
  financeSubjectRules,
  financeWarehouse,
  paymentTasks,
} from '@pixel-scientists/finance/server';
import { organisationNames, partyNames } from '@pixel-scientists/party/server';

import type { ModuleSettings } from '../config.ts';
import type { TenantTransaction } from '../database.ts';
import { recordHistory } from '../platform/audit-log/index.ts';
import { recordTaskRouteList } from '../platform/tasks/index.ts';
import { route } from '../routes/register.ts';
import { financeRepoint } from './finance-repoint.ts';
import { grantsLedgerSources } from './grants-payments.ts';
import { bankDetailsVault, sha256, type BankDetailKeys } from './finance-seal.ts';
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

/** The name of each id that is an organisation or a person of the tenant. */
async function payeeNames(
  tx: TenantTransaction,
  partyIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(partyIds)];
  const names = new Map(await organisationNames(tx, ids));
  for (const id of ids) {
    if (names.has(id)) continue;
    const own = (await partyNames.names(tx, id))?.find((name) => name.partyId === id);
    if (own !== undefined) names.set(id, own.name);
  }
  return names;
}

export const financeComposition: ModuleFactory = ({ platform, settings }) => {
  const keys = keysOf(settings.finance);
  const payments = paymentTasks(payeeNames);
  const handlers = financeHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    vault: keys === undefined ? undefined : bankDetailsVault(keys),
    sha256,
    newId: randomUUID,
    payeeNames,
    ledger: grantsLedgerSources,
  });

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
      route(financeRoutes.getPayeeReference, handlers.getPayeeReference),
      route(financeRoutes.setPayeeReference, handlers.setPayeeReference),
      route(financeRoutes.getPaymentReference, handlers.getPaymentReference),
      route(financeRoutes.setPaymentReference, handlers.setPaymentReference),
      route(financeRoutes.getLedgerLayout, handlers.getLedgerLayout),
      route(financeRoutes.setLedgerLayout, handlers.setLedgerLayout),
      route(financeRoutes.exportLedger, handlers.exportLedger),
      ...recordTaskRouteList(
        { list: financeRoutes.listPaymentTasks, add: financeRoutes.addPaymentTask },
        'requestId',
        payments,
      ),
    ],
    subjectRules: financeSubjectRules,
    taskOwners: [payments],
    repoints: [financeRepoint],
    warehouse: [financeWarehouse],
    erasure: [financeErasure],
    subjectData: [financeSubjectData],
  };
};
