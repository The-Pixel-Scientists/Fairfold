// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the finance schema (migrations 0143
// and 0144). Its functions all run as the caller: the triggers call them as
// app_api, and the server reads through them.

import type { SchemaCatalogue } from './index.ts';

export const finance: SchemaCatalogue = {
  executableBy: [
    // The member the session proves, for every trigger that checks who acts.
    ['finance.acting_member(boolean)', ['app_api']],
    // The end of a cooling-off period.
    ['finance.add_working_days(timestamp with time zone, integer)', ['app_api']],
    // The version a payee is paid to now, and whether it can be paid.
    ['finance.active_bank_account_version(uuid)', ['app_api']],
    ['finance.payee_payable(uuid)', ['app_api']],
    // Why a run cannot be released, for the trigger and for the screen.
    ['finance.payment_run_release_problem(uuid)', ['app_api']],
  ],
};
