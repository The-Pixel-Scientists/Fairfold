-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0120, down: take back the publication job's reads, the subject
-- access export's privacy reads and erasure's delete of monitoring answers.
-- The worker's earlier rights on these tables (0029, 0045, 0061 and 0089)
-- stay.

REVOKE SELECT (timezone) ON app.tenant FROM app_worker;
REVOKE SELECT (funder_identifier, funder_name, identifier_prefix, updated_at)
   ON grants.publisher_setting FROM app_worker;
REVOKE SELECT (updated_at) ON grants.round FROM app_worker;
REVOKE SELECT (summary, updated_at) ON grants.programme FROM app_worker;

REVOKE SELECT (subject_person_id, received_at, channel, summary, identity_check,
               export_job_request_id, erasure_job_request_id, created_at, updated_at, updated_by)
   ON privacy.rights_request FROM app_worker;
REVOKE SELECT (title, completed_by, created_at, created_by, updated_at, updated_by)
   ON privacy.request_task FROM app_worker;

REVOKE SELECT (tenant_id, id, application_id), DELETE
   ON grants.monitoring_response FROM app_worker;
