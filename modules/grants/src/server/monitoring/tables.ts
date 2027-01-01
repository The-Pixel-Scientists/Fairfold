// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables this folder reads, with the columns it uses (migration 0051).
// Only this folder names `grants.monitoring_response` (ADR 0032). Inserts take
// `tenant_id` from `app.current_tenant_id()`, never from a value.

import type { Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type MonitoringTables = {
  'grants.monitoring_response': {
    id: Generated<string>;
    tenant_id: string;
    round_id: string;
    application_id: string;
    form_version_id: string;
    answers: unknown;
    privacy_notice_version: string;
    consent_given_at: Generated<Date>;
  };
  'grants.form_version': {
    id: string;
    round_id: string;
    status: 'draft' | 'published';
    definition: unknown;
  };
  'grants.application': {
    id: string;
    round_id: string;
    organisation_id: string | null;
    status: string;
    stage_id: string | null;
    applicant_person_id: string;
  };
  'grants.stage': { id: string; round_id: string; name: string; position: number };
  'grants.stage_transition': { application_id: string; round_id: string; to_stage_id: string };
  'grants.decision': { application_id: string; outcome: string; released_at: Date | null };
  'grants.round': {
    id: string;
    programme_id: string;
    title: string;
    closes_at: Date;
    timezone: string;
    monitoring_form_version_id: string | null;
    updated_by: string;
    updated_at: { __select__: Date; __insert__: never; __update__: never };
  };
  'grants.adjustment': {
    round_id: string;
    organisation_id: string;
    application_id: string | null;
    kind: 'deadline_extension' | 'alternative_route';
    closes_at: Date | null;
    revoked_at: Date | null;
  };
  'grants.programme': { id: string; title: string };
  'app.tenant_module': { module: string; enabled: boolean };
};

/** The transaction typed to the tables the monitoring code uses. */
export function monitoringDb(tx: Tx) {
  return tx.$extendTables<MonitoringTables>();
}
