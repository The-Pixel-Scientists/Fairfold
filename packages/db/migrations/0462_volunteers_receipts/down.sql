-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0462, down: remove the receipts with expense claims. It refuses,
-- before it changes anything, while there is one, as migration 0163's does
-- and for its reasons: the file would stay, linked to nothing.

DO $refuse$
BEGIN
  ALTER TABLE volunteers.receipt ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0462 cannot be rolled back while an expense claim holds a receipt: it would be lost with its table.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

-- app.erase_file() as migration 0392 made it.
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

DROP TABLE volunteers.receipt;
DROP FUNCTION volunteers.keep_receipt();
DROP FUNCTION volunteers.check_receipt_change();
REVOKE ALL ON volunteers.expense_claim, volunteers.volunteer FROM owner_app_erase_file;
REVOKE USAGE ON SCHEMA volunteers FROM owner_app_erase_file;
