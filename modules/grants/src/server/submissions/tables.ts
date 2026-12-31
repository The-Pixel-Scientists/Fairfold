// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables the staff submission routes read, with the columns they use
// (migrations 0009 to 0011). Replace this with the generated types once the
// db package exports them. Inserts take `tenant_id` from
// `app.current_tenant_id()`, the transaction's own tenant, never from a value.

import type {
  AdjustmentKind,
  AdjustmentReason,
  ApplicationStatus,
  EligibilityOutcome,
  Outcome,
  RevokeReason,
  SubmissionRoute,
} from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

export type SubmissionTables = {
  'grants.programme': { id: string; title: string };
  'grants.round': {
    id: string;
    programme_id: string;
    title: string;
    closes_at: Date;
    timezone: string;
  };
  'grants.adjustment': {
    id: Generated<string>;
    tenant_id: string;
    round_id: string;
    organisation_id: string;
    application_id: string | null;
    kind: AdjustmentKind;
    closes_at: Date | null;
    reason_code: AdjustmentReason;
    granted_by: string;
    granted_at: Generated<Date>;
    revoked_by: string | null;
    revoked_at: Date | null;
    revoke_reason_code: RevokeReason | null;
  };
  'grants.stage': { id: string; round_id: string; name: string; position: number };
  'grants.form_version': {
    id: string;
    round_id: string;
    version: number;
    status: string;
    definition: unknown;
  };
  'grants.application': {
    id: string;
    round_id: string;
    form_version_id: string;
    applicant_person_id: string;
    organisation_id: string | null;
    host_organisation_id: string | null;
    status: ApplicationStatus;
    answers: unknown;
    /** Set for every submitted or withdrawn application, which are the only ones read here. */
    stage_id: string;
    submitted_at: Date;
    submitted_late: boolean;
    withdrawn_at: Date | null;
    submission_route: SubmissionRoute;
    submitted_by: string | null;
    created_by: string | null;
    updated_by: string | null;
    organisation_snapshot_id: string | null;
    /** An application's id in the system it was imported from (migration 0289). */
    external_reference: string | null;
  };
  'grants.decision': {
    id: string;
    application_id: string;
    outcome: Outcome;
    recorded_at: Date;
    released_at: Date | null;
  };
  /** What the applicant was told with a decision (migration 0530). */
  'grants.decision_feedback': { decision_id: string; feedback: string };
  'grants.eligibility_result': {
    id: string;
    application_id: string;
    outcome: EligibilityOutcome;
    stopping_field_id: string | null;
    checked_at: Date;
  };
  'grants.application_revision': {
    id: string;
    application_id: string;
    requested_at: Date;
    requested_by: string;
    changed_fields: string[];
    closing: 'resubmitted' | 'cancelled' | null;
    closed_at: Date | null;
    closed_by: string | null;
  };
  'grants.stage_transition': {
    id: Generated<string>;
    tenant_id: string;
    round_id: string;
    application_id: string;
    from_stage_id: string | null;
    to_stage_id: string;
    moved_at: Generated<Date>;
    moved_by: string;
  };
  'app.membership': { id: string; user_id: string };
  'app.tenant_module': { module: string; enabled: boolean };
};

/** The transaction typed to the tables the submission routes use. */
export function submissionsDb(tx: Tx) {
  return tx.$extendTables<SubmissionTables>();
}
