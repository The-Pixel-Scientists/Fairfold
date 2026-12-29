// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the Payments pages, inside the funder's address.

export const PAYMENTS_PATH = '/payments';
export const PAYEES_PATH = '/payments/payees';
export const LEDGER_PATH = '/payments/ledger';
export const LEDGER_EXPORT_PATH = '/payments/ledger-export';
export const BANK_PATH = '/payments/bank';

export const OWED_PATH = '/payments/owed';
export const NEW_OWED_PATH = '/payments/owed/new';
export const OWED_SETTINGS_PATH = '/payments/owed/settings';
export const ACCOUNTS_PATH = '/payments/accounts';
export const ACCOUNTS_RECORDS_PATH = '/payments/accounts/records';
export const ACCOUNTS_SETTINGS_PATH = '/payments/accounts/settings';
export const ACCOUNTS_CODES_PATH = '/payments/accounts/codes';
export const ACCOUNTS_LAYOUT_PATH = '/payments/accounts/layout';
export { ACCOUNTS_CONNECTED_PATH } from '../contracts/index.ts';
export const ACCOUNTS_FILES_PATH = '/payments/accounts/files';

export const owedPath = (owedId: string) => `/payments/owed/${owedId}`;
export const accountsRecordPath = (recordId: string) => `/payments/accounts/records/${recordId}`;
export const accountsFilePath = (fileId: string) => `${ACCOUNTS_FILES_PATH}/${fileId}`;
export const accountsFileRecordsPath = (fileId: string) =>
  `${ACCOUNTS_RECORDS_PATH}?file=${fileId}`;
export const payeePath = (partyId: string) => `/payments/payees/${partyId}`;
export const runPath = (runId: string) => `/payments/runs/${runId}`;
export const remittancePath = (runId: string) => `/payments/runs/${runId}/remittance`;

/** Earlier than any payment, so a ledger from it holds every one. */
export const EVER = '2000-01-01';

/** The ledger of every payment to one payee. */
export const payeeLedgerPath = (partyId: string) =>
  `${LEDGER_PATH}?${new URLSearchParams({ from: EVER, payee: partyId }).toString()}`;
