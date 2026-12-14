// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the Payments pages, inside the funder's address.

export const PAYMENTS_PATH = '/payments';
export const PAYEES_PATH = '/payments/payees';
export const LEDGER_EXPORT_PATH = '/payments/ledger-export';

export const payeePath = (partyId: string) => `/payments/payees/${partyId}`;
export const runPath = (runId: string) => `/payments/runs/${runId}`;
