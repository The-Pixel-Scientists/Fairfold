// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' server entry point (ADR 0016, ADR 0052). `financeHandlers` is
// for apps/api/src/modules/finance.ts alone, which registers the routes.
// `financeApprovalKinds` is for the platform's list of approval kinds, and
// `financeSubjectRules` for its audit writer. `financePayments` is the
// contract other tools call to ask for a payment and to read where it
// stands, in their own request's transaction. `financeWarehouse` feeds the
// warehouse snapshot, and `financeSubjectData` and `financeErasure` take
// part in subject access and erasure.

import { codeHandlers } from './accounts/codes.ts';
import { fileHandlers } from './accounts/files.ts';
import { linkHandlers } from './accounts/link.ts';
import { recordHandlers } from './accounts/records.ts';
import { bankHandlers } from './bank.ts';
import { bankDetailsHandlers } from './bank-details.ts';
import type { FinanceDependencies } from './context.ts';
import { ledgerHandlers } from './ledger.ts';
import { owedHandlers } from './owed.ts';
import { requestHandlers } from './requests.ts';
import { runHandlers } from './runs.ts';

export { financeApprovalKinds } from './approvals.ts';
export { financeSubjectRules } from './audit.ts';
export { financeErasure } from './erasure.ts';
export {
  accountsCodesChange,
  accountsLinkChange,
  accountsMappingChange,
  referenceChange,
} from './last-changes.ts';
export { financeSubjectData } from './subject-data.ts';
export { financeWarehouse } from './warehouse.ts';
export { openPackages, openSignIns } from './accounts/packages.ts';
export { linkToCheck, workOnLink, type AccountsWorkDependencies } from './accounts/work.ts';
export type {
  AccountsAward,
  AccountsProject,
  AccountsFunds,
  AccountsParts,
  AccountsPlace,
  AccountsSignInBy,
  AccountsWork,
  BankDetailsVault,
  FinanceContext,
  FinanceDependencies,
  GrantsOwed,
  LedgerCommitment,
  LedgerGrant,
  LedgerRepayment,
  LedgerSources,
  OwedGrantFacts,
  OwedPeople,
  PaymentSource,
  SealedPlace,
} from './context.ts';
export { csvField, ledgerCsv } from './ledger-csv.ts';
export {
  baseOf,
  financePayments,
  type FinancePayments,
  type PaymentAsk,
  type PaymentState,
} from './requests.ts';

export function financeHandlers(deps: FinanceDependencies) {
  const link = linkHandlers(deps);
  const records = recordHandlers(deps, link);
  return {
    ...bankDetailsHandlers(deps),
    ...requestHandlers(deps),
    ...runHandlers(deps),
    ...bankHandlers(deps),
    ...ledgerHandlers(deps),
    ...owedHandlers(deps),
    ...link.handlers,
    ...records.handlers,
    ...codeHandlers(deps, link),
    ...fileHandlers(deps, link, records),
  };
}
export { sharedBankDetails, type SharedBankDetails } from './shared-details.ts';
export { owedTasks, paymentTasks } from './tasks.ts';
export { financeOwedOnGrant } from './owed.ts';
export { financeOwed } from './owed-read.ts';
export { sumSentToAccounts } from './accounts-sent.ts';
export { sendOwedEmail, type ReminderJobDependencies } from './owed-reminders.ts';
