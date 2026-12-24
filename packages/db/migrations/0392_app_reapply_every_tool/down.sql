-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0392, down: app.tenant_ids() lists active tenants alone again, as
-- migration 0024 made it, and app.erase_file() takes a ledger row only for a
-- file of an application, as migration 0049 made it.

GRANT CREATE ON SCHEMA app TO owner_app_erase_file;
SET LOCAL ROLE owner_app_erase_file;

CREATE OR REPLACE FUNCTION app.erase_file(file_id uuid, job_request_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  erased integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM app.job_request r
    JOIN party.party p ON p.tenant_id = r.tenant_id AND p.id::text = r.filters ->> 'partyId'
   WHERE r.tenant_id = erase_tenant AND r.id = erase_file.job_request_id
     AND r.kind = 'erasure' AND r.permission = 'platform.erasure.request'
     AND r.status = 'running' AND p.status = 'erased';
  IF NOT FOUND
     AND NOT (erase_file.job_request_id IS NULL
              AND EXISTS (SELECT FROM app.restore_mode m WHERE m.active)
              AND EXISTS (SELECT FROM grants.application_file l
                            JOIN grants.application a
                              ON a.tenant_id = l.tenant_id AND a.id = l.application_id
                            JOIN party.party p
                              ON p.tenant_id = a.tenant_id AND p.id = a.applicant_person_id
                            JOIN app.erasure_ledger e
                              ON e.tenant_id = p.tenant_id AND e.subject_party_id = p.id
                           WHERE l.tenant_id = erase_tenant AND l.file_id = erase_file.file_id
                             AND p.status = 'erased' AND e.kind = 'party_erased')) THEN
    RAISE EXCEPTION 'Erasing a file needs a running erasure request of this tenant whose party is erased, or in restore mode its ledger row.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE app.file f SET erased_at = pg_catalog.now()
   WHERE f.tenant_id = erase_tenant AND f.id = erase_file.file_id AND f.erased_at IS NULL;
  GET DIAGNOSTICS erased = ROW_COUNT;
  RETURN erased = 1;
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_erase_file;

REVOKE ALL ON crm.logged_email_file, crm.logged_email_party FROM owner_app_erase_file;
REVOKE USAGE ON SCHEMA crm FROM owner_app_erase_file;

GRANT CREATE ON SCHEMA app TO owner_app_tenant_ids;
SET LOCAL ROLE owner_app_tenant_ids;

CREATE OR REPLACE FUNCTION app.tenant_ids()
  RETURNS SETOF uuid
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT t.id FROM app.tenant AS t WHERE t.status = 'active' ORDER BY t.id;
END;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_tenant_ids;

DROP POLICY restore_mode_tenant_ids_select ON app.restore_mode;
REVOKE ALL ON app.restore_mode FROM owner_app_tenant_ids;
