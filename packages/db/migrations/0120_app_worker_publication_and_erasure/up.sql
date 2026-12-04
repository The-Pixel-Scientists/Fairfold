-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0120, up: three worker jobs' missing rights. Row-level security
-- keeps every read and the delete to the job's tenant.
--
-- The publication preparation job (0118) reads what grants' 360Giving build
-- and committed figures read (modules/grants/src/server/export/): the
-- tenant's time zone, the funder's publisher details, and a released award's
-- round and programme. The worker already reads every decision (0029), so the
-- released-only filter stays in the one query both share (rule 8). SELECT
-- only, and no key, actor or set-up column it does not use.
--
-- The subject access export reads exactly the columns `privacySubjectData`
-- (modules/privacy/src/server/subject-data.ts) lists. The worker already
-- reads the rest of them (0089), and every clock event.
--
-- Erasure deletes an erased applicant's equality monitoring answers
-- (ADR 0032) by application. The worker reads a response's tenant, id and
-- application, never its answers, consent or form version. The UPDATE denial
-- and the erased-applicant trigger (0051) stay as they are.

GRANT SELECT (timezone) ON app.tenant TO app_worker;
GRANT SELECT (funder_identifier, funder_name, identifier_prefix, updated_at)
   ON grants.publisher_setting TO app_worker;
GRANT SELECT (updated_at) ON grants.round TO app_worker;
GRANT SELECT (summary, updated_at) ON grants.programme TO app_worker;

GRANT SELECT (subject_person_id, received_at, channel, summary, identity_check,
              export_job_request_id, erasure_job_request_id, created_at, updated_at, updated_by)
   ON privacy.rights_request TO app_worker;
GRANT SELECT (title, completed_by, created_at, created_by, updated_at, updated_by)
   ON privacy.request_task TO app_worker;

GRANT SELECT (tenant_id, id, application_id), DELETE
   ON grants.monitoring_response TO app_worker;
