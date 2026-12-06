-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0123, down: no job request expiry function, and app_worker
-- deletes any request past its expiry again, as 0029 had it. The owner role
-- stays: the roles script, not a migration, creates and removes roles.
-- Requests already expired, and output rows already deleted, stay so.

DROP FUNCTION app.expire_job_request(uuid);
ALTER POLICY expired_delete ON app.job_request USING (expires_at < now());
DROP POLICY expire_job_request_delete ON app.file;
REVOKE SELECT (tenant_id, id, job_output, linked_at, storage_key), DELETE
    ON app.file FROM owner_app_expire_job_request;
REVOKE SELECT (tenant_id, id, status, expires_at, output_file_id), UPDATE (status)
    ON app.job_request FROM owner_app_expire_job_request;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id() FROM owner_app_expire_job_request;
REVOKE USAGE ON SCHEMA app FROM owner_app_expire_job_request;
