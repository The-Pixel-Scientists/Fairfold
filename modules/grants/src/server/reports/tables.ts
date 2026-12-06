// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables the progress report handlers use (migration 0133, and the
// decision of migration 0013). Inserts take `tenant_id` from
// `app.current_tenant_id()`, never from a value. Dates are read cast to
// text, `YYYY-MM-DD`.

import type { Outcome, ReportState } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type ReportTables = {
  'grants.progress_report': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    title: string;
    due_on: string;
    state: Generated<ReportState>;
    submitted_at: Date | null;
    submitted_message_id: string | null;
    reviewed_at: Date | null;
    reviewed_by: string | null;
    reminders: Generated<number>;
    reminded_at: Date | null;
    created_at: Generated<Date>;
    created_by: string;
  };
  'grants.application': {
    id: string;
    organisation_id: string;
    round_id: string;
    status: string;
  };
  'grants.round': {
    id: string;
    report_due_soon_days: number;
    report_escalate_after_days: number;
  };
  'grants.decision': {
    application_id: string;
    outcome: Outcome;
  };
};

export const reportDb = (tx: Tx) => tx.$extendTables<ReportTables>();
