// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the Payments pages, inside the funder's address.

export const PAYMENTS_PATH = '/payments';
export const PAYEES_PATH = '/payments/payees';
export const LEDGER_PATH = '/payments/ledger';
export const LEDGER_EXPORT_PATH = '/payments/ledger-export';

export const payeePath = (partyId: string) => `/payments/payees/${partyId}`;
export const runPath = (runId: string) => `/payments/runs/${runId}`;
export const remittancePath = (runId: string) => `/payments/runs/${runId}/remittance`;

/** Earlier than any payment, so a ledger from it holds every one. */
export const EVER = '2000-01-01';

/** The ledger of every payment to one payee. */
export const payeeLedgerPath = (partyId: string) =>
  `${LEDGER_PATH}?${new URLSearchParams({ from: EVER, payee: partyId }).toString()}`;
