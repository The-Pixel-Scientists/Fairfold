-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0122, up: a job's output goes when its request expires
-- (ADR 0009: outputs are kept 7 days), so an export never outlives an
-- erasure. The approved definer function app.expire_job_request(), on the
-- pattern of 0042's app.delete_swept_file(), is executable by app_worker
-- only and owned by a NOLOGIN role that owns nothing else, made by the roles
-- script (version 7).
--
-- In the transaction's tenant only, and only for a ready request whose
-- expiry has passed by the database's clock, it moves the request to
-- expired (0029's trigger clears its output file) and deletes the output's
-- app.file row if it is a job's output that nothing links and no other
-- request names. It returns that row's storage key, or null when no row
-- went, so the caller removes the object at once; otherwise the file sweep
-- removes it as an object no row points at. Any other request is refused:
-- not this tenant's as not found, anything else as not ready. The caller
-- writes the audit event.
--
-- app_worker may no longer delete a ready request, even past its expiry:
-- it expires it first, so its output never outlives it.

CREATE FUNCTION app.expire_job_request(job_request_id uuid)
  RETURNS text
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  expire_tenant CONSTANT uuid := app.current_tenant_id();
  request record;
  output_key text;
BEGIN
  IF expire_tenant IS NULL THEN
    RAISE EXCEPTION 'Expiring a job request needs a tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  SELECT r.status, r.expires_at < pg_catalog.now() AS due, r.output_file_id INTO request
    FROM app.job_request r
   WHERE r.tenant_id = expire_tenant AND r.id = expire_job_request.job_request_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Job request % is not in this tenant.', expire_job_request.job_request_id
      USING ERRCODE = 'no_data_found';
  END IF;
  IF request.status <> 'ready' OR request.due IS NOT TRUE THEN
    RAISE EXCEPTION 'Job request % is not ready and past its expiry.', expire_job_request.job_request_id
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  UPDATE app.job_request r SET status = 'expired'
   WHERE r.tenant_id = expire_tenant AND r.id = expire_job_request.job_request_id;
  DELETE FROM app.file f
   WHERE f.tenant_id = expire_tenant AND f.id = request.output_file_id
     AND f.job_output AND f.linked_at IS NULL
     AND NOT EXISTS (SELECT FROM app.job_request o
                      WHERE o.tenant_id = f.tenant_id AND o.output_file_id = f.id)
  RETURNING f.storage_key INTO output_key;
  RETURN output_key;
END
$function$;

CREATE POLICY expire_job_request_delete ON app.file AS RESTRICTIVE FOR DELETE
  TO owner_app_expire_job_request
  USING (job_output AND linked_at IS NULL);

ALTER POLICY expired_delete ON app.job_request
  USING (expires_at < now() AND status <> 'ready');

GRANT USAGE ON SCHEMA app TO owner_app_expire_job_request;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO owner_app_expire_job_request;
GRANT SELECT (tenant_id, id, status, expires_at, output_file_id), UPDATE (status)
   ON app.job_request TO owner_app_expire_job_request;
GRANT SELECT (tenant_id, id, job_output, linked_at, storage_key), DELETE
   ON app.file TO owner_app_expire_job_request;

REVOKE ALL ON FUNCTION app.expire_job_request(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.expire_job_request(uuid) TO app_worker;
GRANT CREATE ON SCHEMA app TO owner_app_expire_job_request;
ALTER FUNCTION app.expire_job_request(uuid) OWNER TO owner_app_expire_job_request;
REVOKE CREATE ON SCHEMA app FROM owner_app_expire_job_request;
