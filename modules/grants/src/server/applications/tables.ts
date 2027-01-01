// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables the application routes add to the programme set-up's (migrations
// 0010 and 0011). Replace this with the
// generated types once the db package exports them. Inserts take `tenant_id`
// from `app.current_tenant_id()`, the transaction's own tenant, never from a
// value.

import type {
  AdjustmentKind,
  ApplicationStatus,
  EligibilityOutcome,
  Outcome,
  SubmissionRoute,
} from '../../contracts/index.ts';
import { grantsDb, type Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

/** A jsonb column, which pg reads as a value and takes as text. */
type Json = {
  readonly __select__: unknown;
  readonly __insert__: string | undefined;
  readonly __update__: string;
};

type ApplicationTables = {
  'grants.form_version': {
    id: string;
    round_id: string;
    version: number;
    status: 'draft' | 'published';
    definition: unknown;
  };
  'grants.application': {
    id: Generated<string>;
    tenant_id: string;
    round_id: string;
    form_version_id: string;
    applicant_person_id: string;
    organisation_id: string | null;
    applicant_kind: Generated<'organisation' | 'individual'>;
    host_organisation_id: Generated<string | null>;
    organisation_snapshot_id: Generated<string | null>;
    status: Generated<ApplicationStatus>;
    answers: Json;
    answers_version: Generated<number>;
    stage_id: Generated<string | null>;
    submitted_at: Generated<Date | null>;
    submitted_late: Generated<boolean>;
    withdrawn_at: Generated<Date | null>;
    updated_at: Generated<Date>;
    submission_route: Generated<SubmissionRoute>;
    submitted_by: Generated<string | null>;
    created_by: string;
    updated_by: string;
  };
  'grants.round_entry': {
    round_id: string;
    applicants: 'organisations' | 'individuals';
    host: 'none' | 'optional' | 'required';
  };
  'grants.adjustment': {
    id: string;
    round_id: string;
    organisation_id: string;
    application_id: string | null;
    kind: AdjustmentKind;
    closes_at: Date | null;
    revoked_at: Date | null;
  };
  'grants.application_file': {
    tenant_id: string;
    id: Generated<string>;
    application_id: string;
    file_id: string;
    field_id: string;
    created_by: string;
    created_at: Generated<Date>;
    removed_at: Generated<Date | null>;
  };
  'app.file': {
    id: string;
    name: string;
    content_type: string;
    size_bytes: string;
    created_at: Date;
  };
  'grants.decision': {
    id: string;
    application_id: string;
    outcome: Outcome;
    amount_minor: string | null;
    currency: string | null;
    released_at: Date | null;
  };
  'grants.decision_feedback': { decision_id: string; feedback: string };
  'grants.feedback_correction': { decision_id: string; corrected_at: Date };
  'grants.closeout': { application_id: string };
  'grants.eligibility_result': {
    id: Generated<string>;
    checked_at: Generated<Date>;
    tenant_id: string;
    application_id: string;
    form_version_id: string;
    outcome: EligibilityOutcome;
    stopping_field_id: string | null;
    checked_by: string;
  };
  'grants.stage_transition': {
    tenant_id: string;
    round_id: string;
    application_id: string;
    from_stage_id: string | null;
    to_stage_id: string;
    moved_by: string;
  };
  // Colleagues on an application (#242, migration 0381).
  'grants.application_colleague': {
    tenant_id: string;
    id: Generated<string>;
    application_id: string;
    email: string | null;
    may_submit: Generated<boolean>;
    person_id: Generated<string | null>;
    invited_by: string;
    invited_at: Generated<Date>;
    accepted_at: Generated<Date | null>;
    ending: Generated<'declined' | 'withdrawn' | 'removed' | 'left' | null>;
    ended_at: Generated<Date | null>;
    ended_by: Generated<string | null>;
  };
  'grants.application_revision': {
    tenant_id: string;
    id: Generated<string>;
    application_id: string;
    message_id: string;
    answers_version_before: number;
    requested_at: Generated<Date>;
    requested_by: string;
    changed_fields: Generated<string[]>;
    closing: Generated<'resubmitted' | 'cancelled' | null>;
    closed_at: Generated<Date | null>;
    closed_by: Generated<string | null>;
    answers_version_after: Generated<number | null>;
  };
  'grants.submitted_answers': {
    tenant_id: string;
    application_id: string;
    revision_id: string;
    answers_version: number;
    answers: Json;
    /** Changes under way when staff took the request back (migration 0740). */
    unsent: Generated<boolean>;
  };
};

/** The transaction typed to the tables the application routes use. */
export function applicationsDb(tx: Tx) {
  return grantsDb(tx).$extendTables<ApplicationTables>();
}

export type ApplicationsDb = ReturnType<typeof applicationsDb>;
