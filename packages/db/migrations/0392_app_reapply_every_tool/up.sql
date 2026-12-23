-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0392, up: a restore erases people again in every tool (#457, ADR
-- 0027 and ADR 0011, "Erasure and restores").
--
-- app.reapply_erasure_ledger() (migration 0049) erases the party, their
-- applications' answers and files. What the other tools hold about them is
-- the modules' erasure contributions' to clear, which the operator command
-- `pnpm restore:erase-again` now runs after it, for each tenant. Two of the
-- database's own rules stood in its way, and each is widened in restore mode
-- alone. No role gains a function.
--
-- - app.tenant_ids() lists active tenants. In restore mode it lists every
--   tenant, whatever its status: a suspended tenant's restored data is live
--   again the moment it is reactivated. The worker is held at zero then, so
--   nothing else fans out over the longer list.
-- - app.erase_file() took a ledger row as its authority only for a file of
--   the erased person's applications. It takes one for a file attached to an
--   email logged against them too, which crm's contribution erases.
--
-- The owner of app.tenant_ids() reads restore mode under a policy of its own,
-- so that a later change to restore_mode_select cannot drop it.

GRANT SELECT (active) ON app.restore_mode TO owner_app_tenant_ids;
CREATE POLICY restore_mode_tenant_ids_select ON app.restore_mode FOR SELECT
  TO owner_app_tenant_ids USING (true);

GRANT CREATE ON SCHEMA app TO owner_app_tenant_ids;
SET LOCAL ROLE owner_app_tenant_ids;

CREATE OR REPLACE FUNCTION app.tenant_ids()
  RETURNS SETOF uuid
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT t.id FROM app.tenant AS t
   WHERE t.status = 'active' OR EXISTS (SELECT FROM app.restore_mode AS m WHERE m.active)
   ORDER BY t.id;
END;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_tenant_ids;

GRANT USAGE ON SCHEMA crm TO owner_app_erase_file;
GRANT SELECT (tenant_id, email_id, file_id) ON crm.logged_email_file TO owner_app_erase_file;
GRANT SELECT (tenant_id, email_id, party_id) ON crm.logged_email_party TO owner_app_erase_file;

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
              AND EXISTS (SELECT FROM party.party p
                            JOIN app.erasure_ledger e
                              ON e.tenant_id = p.tenant_id AND e.subject_party_id = p.id
                           WHERE p.tenant_id = erase_tenant AND p.status = 'erased'
                             AND e.kind = 'party_erased'
                             AND p.id IN (
                               SELECT a.applicant_person_id
                                 FROM grants.application_file l
                                 JOIN grants.application a
                                   ON a.tenant_id = l.tenant_id AND a.id = l.application_id
                                WHERE l.tenant_id = erase_tenant AND l.file_id = erase_file.file_id
                                UNION ALL
                               SELECT about.party_id
                                 FROM crm.logged_email_file l
                                 JOIN crm.logged_email_party about
                                   ON about.tenant_id = l.tenant_id AND about.email_id = l.email_id
                                WHERE l.tenant_id = erase_tenant
                                  AND l.file_id = erase_file.file_id))) THEN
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
