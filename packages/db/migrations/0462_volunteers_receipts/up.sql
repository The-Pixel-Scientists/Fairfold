-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0462, up: photographs and PDFs of receipts with an expense claim.
-- Until now a claim said what was spent and the receipts went by email or on
-- paper. The volunteer adds them on the portal, or a member adds them for
-- somebody who handed over paper, until approval is asked for. After that they
-- are fixed, as the claim's lines are. MAX_RECEIPTS in
-- modules/volunteers/src/contracts/expenses.ts is the cap on how many.

--
-- When a person is erased, the worker erases each file through
-- app.erase_file(), as it does an application's (ADR 0030). The link stays, as
-- a claim's other rows do, and leads to a file with no name and no contents.
-- After a restore a ledger row is the authority for that, so app.erase_file()
-- learns who a receipt is about.

-- One receipt, one file. Removing the link releases the file for the sweep to
-- delete (ADR 0030, ADR 0047).
CREATE TABLE volunteers.receipt (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL,
  file_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_id),
  FOREIGN KEY (tenant_id, claim_id) REFERENCES volunteers.expense_claim (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX receipt_claim ON volunteers.receipt (tenant_id, claim_id);
CREATE INDEX receipt_created_by ON volunteers.receipt (tenant_id, created_by);
SELECT app.enable_tenant_rls('volunteers.receipt');
CREATE POLICY deny_update ON volunteers.receipt AS RESTRICTIVE FOR UPDATE
  TO app_api, app_worker, app_queue, app_auth USING (false);
CREATE TRIGGER set_created_at BEFORE INSERT ON volunteers.receipt
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- A claim's receipts change only while it is with the volunteer or being
-- checked, and never once the person is erased. A claim the caller cannot see
-- is left to row-level security and the foreign key.
CREATE FUNCTION volunteers.check_receipt_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  receipt volunteers.receipt;
  claim_status text;
  person uuid;
BEGIN
  receipt := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT c.status, v.person_id INTO claim_status, person
    FROM volunteers.expense_claim AS c
    JOIN volunteers.volunteer AS v ON v.tenant_id = c.tenant_id AND v.id = c.volunteer_id
   WHERE c.tenant_id = receipt.tenant_id AND c.id = receipt.claim_id;
  IF person IS NOT NULL AND party.is_erased(receipt.tenant_id, person) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF claim_status NOT IN ('claimed', 'returned') THEN
    RAISE EXCEPTION 'A claim that was asked for keeps its receipts.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipt_fixed';
  END IF;
  RETURN receipt;
END
$function$;
CREATE TRIGGER check_receipt_change BEFORE INSERT OR DELETE ON volunteers.receipt
  FOR EACH ROW EXECUTE FUNCTION volunteers.check_receipt_change();

CREATE FUNCTION volunteers.keep_receipt()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM app.link_file(NEW.file_id);
  ELSE
    PERFORM app.release_file(OLD.file_id);
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER keep_receipt AFTER INSERT OR DELETE ON volunteers.receipt
  FOR EACH ROW EXECUTE FUNCTION volunteers.keep_receipt();

GRANT SELECT, DELETE, INSERT (tenant_id, claim_id, file_id, created_by)
   ON volunteers.receipt TO app_api;

GRANT SELECT ON volunteers.receipt TO app_worker;

GRANT USAGE ON SCHEMA volunteers TO owner_app_erase_file;
GRANT SELECT (tenant_id, claim_id, file_id) ON volunteers.receipt TO owner_app_erase_file;
GRANT SELECT (tenant_id, id, volunteer_id) ON volunteers.expense_claim TO owner_app_erase_file;
GRANT SELECT (tenant_id, id, person_id) ON volunteers.volunteer TO owner_app_erase_file;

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
                                  AND l.file_id = erase_file.file_id
                                UNION ALL
                               SELECT v.person_id
                                 FROM volunteers.receipt l
                                 JOIN volunteers.expense_claim c
                                   ON c.tenant_id = l.tenant_id AND c.id = l.claim_id
                                 JOIN volunteers.volunteer v
                                   ON v.tenant_id = c.tenant_id AND v.id = c.volunteer_id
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
