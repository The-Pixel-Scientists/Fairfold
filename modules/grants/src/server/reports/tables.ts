// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables the progress report handlers use (migrations 0133 and
// 0231, and the decision of migration 0013). Inserts take `tenant_id` from
// `app.current_tenant_id()`, never from a value. Dates are read cast to
// text, `YYYY-MM-DD`.

import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';

import type { Outcome, ReportState } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

/** A JSON column: read as its value, written as its JSON text. */
type Json<T> = {
  readonly __select__: T;
  readonly __insert__: string;
  readonly __update__: string;
};

/** A JSON column the database fills in when an insert leaves it out. */
type JsonWithDefault<T> = {
  readonly __select__: T;
  readonly __insert__: string | undefined;
  readonly __update__: string;
};

type ReportTables = {
  'grants.progress_report': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    title: string;
    due_on: string;
    covers_from: string | null;
    covers_to: string | null;
    state: Generated<ReportState>;
    submitted_at: Date | null;
    first_submitted_at: Date | null;
    submitted_message_id: string | null;
    reviewed_at: Date | null;
    reviewed_by: string | null;
    reminders: Generated<number>;
    reminded_at: Date | null;
    created_at: Generated<Date>;
    created_by: string;
    definition: Json<FormDefinition | null> | null;
    answers: JsonWithDefault<Answers>;
    answers_saved_at: Date | null;
    return_notes: Generated<unknown>;
  };
  'grants.report_date_change': { report_id: string; created_at: Date };
  'grants.award_condition': {
    id: string;
    application_id: string;
    report_id: string | null;
    state: Generated<'open' | 'met' | 'waived'>;
    decided_at: Date | null;
    decided_by: string | null;
  };
  'grants.application': {
    id: string;
    organisation_id: string | null;
    applicant_person_id: string;
    round_id: string;
    status: string;
  };
  'grants.round': {
    id: string;
    programme_id: string;
    report_due_soon_days: number;
    report_escalate_after_days: number;
    report_form: Json<FormDefinition | null> | null;
  };
  'grants.decision': {
    application_id: string;
    outcome: Outcome;
    released_at: Date | null;
  };
};

export const reportDb = (tx: Tx) => tx.$extendTables<ReportTables>();
