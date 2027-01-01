// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables the CSV export routes and job read, with the columns they read.
// The job runs as app_worker, which reads only the columns migrations 0029,
// 0044, 0045, 0059 and 0126 grant it. Writes go through the job request's
// status columns alone.

import type { Tx } from '../programme/tables.ts';

type JobRequestStatus = 'queued' | 'running' | 'ready' | 'failed' | 'expired';

type Tables = {
  'grants.application': {
    id: string;
    round_id: string;
    stage_id: string;
    form_version_id: string;
    organisation_id: string | null;
    applicant_person_id: string;
    status: string;
    answers: unknown;
    submitted_at: Date | null;
    submitted_late: boolean;
    external_reference: string | null;
  };
  'grants.decision': {
    id: string;
    application_id: string;
    outcome: string;
    released_at: Date | null;
    recorded_at: Date;
  };
  'grants.round': { id: string; programme_id: string; title: string; closes_at: Date };
  'grants.programme': { id: string; title: string };
  'grants.stage': { id: string; name: string };
  'grants.form_version': { id: string; definition: unknown };
  'grants.eligibility_result': {
    id: string;
    application_id: string;
    outcome: string;
    checked_at: Date;
  };
  'grants.application_owner': { application_id: string; membership_id: string };
  'grants.application_label': { application_id: string; label_id: string };
  'grants.label': { id: string; name: string };
  'app.membership': { id: string; roles: string[]; status: string };
  'app.tenant_module': { module: string; enabled: boolean };
  'app.job_request': {
    id: string;
    kind: string;
    requested_by: string;
    filters: unknown;
    field_ids: string[];
    status: JobRequestStatus;
    failure_code: string | null;
    output_file_id: string | null;
    requested_at: Date;
    expires_at: Date | null;
  };
};

export type CsvExportTables = Tables;

export const csvExportDb = (tx: Tx) => tx.$extendTables<Tables>();
