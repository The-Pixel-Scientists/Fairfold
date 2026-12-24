-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0393, down: puts back the functions of migrations 0391 and 0143.
-- They look only at approved details, so a payee whose details were stopped
-- while in use, for suspected fraud say, would be paid at the account those
-- replaced. This refuses, before it changes anything, while there is one.
-- Row-level security hides every tenant's rows from migrator, but validating
-- a check reads every row whatever the policies. Outside development the
-- rollback is a restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE finance.bank_account_version
    ADD CONSTRAINT rollback_empty CHECK (status <> 'withdrawn' OR active_from IS NULL OR closed_at < active_from);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0393 cannot be rolled back while bank details were stopped in use: the account they replaced would be paid again.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;
ALTER TABLE finance.bank_account_version DROP CONSTRAINT rollback_empty;

CREATE OR REPLACE FUNCTION finance.check_bank_account_version_update()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  request record;
  actor uuid;
BEGIN
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.payee_party_id, NEW.proposed_by, NEW.proposed_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.payee_party_id, OLD.proposed_by, OLD.proposed_at) THEN
    RAISE EXCEPTION 'A version keeps its payee and who entered it.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_fixed';
  END IF;

  -- Deleting the details keeps the row with its ids, status and codes. A
  -- rejected or withdrawn version's may go at any time; any version of an
  -- erased payee's may go when erasure runs (migration 0391). A version a
  -- run paid keeps its details either way (refuse_paid_details_deletion).
  IF OLD.details_deleted_at IS NULL AND NEW.account_number IS NULL THEN
    IF (OLD.status NOT IN ('rejected', 'withdrawn')
        AND NOT party.is_erased(OLD.tenant_id, OLD.payee_party_id))
       OR NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Only a rejected or withdrawn version can have its details deleted.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_details_kept';
    END IF;
    NEW.account_name := NULL;
    NEW.sort_code := NULL;
    NEW.roll_number := NULL;
    NEW.bank_code := NULL;
    NEW.bic := NULL;
    NEW.key_version := NULL;
    NEW.account_last4 := NULL;
    NEW.fingerprint := NULL;
    NEW.cop_name := NULL;
    NEW.details_deleted_at := pg_catalog.now();
    RETURN NEW;
  END IF;
  IF (NEW.account_name, NEW.sort_code, NEW.account_number, NEW.roll_number, NEW.key_version,
      NEW.account_last4, NEW.fingerprint, NEW.details_deleted_at, NEW.kind, NEW.country,
      NEW.bic, NEW.bank_code)
     IS DISTINCT FROM
     (OLD.account_name, OLD.sort_code, OLD.account_number, OLD.roll_number, OLD.key_version,
      OLD.account_last4, OLD.fingerprint, OLD.details_deleted_at, OLD.kind, OLD.country,
      OLD.bic, OLD.bank_code) THEN
    RAISE EXCEPTION 'The details of a version never change. Enter a new version instead.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_fixed';
  END IF;
  IF (NEW.cop_result, NEW.cop_name) IS DISTINCT FROM (OLD.cop_result, OLD.cop_name)
     AND (OLD.status <> 'proposed' OR NEW.status <> 'proposed') THEN
    RAISE EXCEPTION 'A Confirmation of Payee result is recorded only while the change waits.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_cop_open';
  END IF;

  IF NEW.status = OLD.status THEN
    IF (NEW.approved_at, NEW.active_from, NEW.closed_by, NEW.closed_at, NEW.close_reason)
       IS DISTINCT FROM
       (OLD.approved_at, OLD.active_from, OLD.closed_by, OLD.closed_at, OLD.close_reason) THEN
      RAISE EXCEPTION 'Only a change of status sets when a version was approved or closed.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_fixed';
    END IF;
    RETURN NEW;
  END IF;

  actor := finance.acting_member(false);
  SELECT r.status, r.requested_by INTO request
    FROM finance.bank_account_version_approval l
    JOIN app.approval_request r ON r.tenant_id = l.tenant_id AND r.id = l.approval_request_id
   WHERE l.tenant_id = NEW.tenant_id AND l.version_id = NEW.id;

  IF OLD.status = 'proposed' AND NEW.status = 'approved' THEN
    IF request.status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'A version is approved only once its approval request is.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_approval_needed';
    END IF;
    IF EXISTS (
      SELECT FROM finance.bank_account_version_approval l
        JOIN app.approval_decision d
          ON d.tenant_id = l.tenant_id AND d.request_id = l.approval_request_id
       WHERE l.tenant_id = NEW.tenant_id AND l.version_id = NEW.id AND d.outcome = 'approve'
         AND NOT EXISTS (SELECT FROM finance.bank_account_verification v
                          WHERE v.tenant_id = d.tenant_id AND v.version_id = NEW.id
                            AND v.verified_by = d.decided_by)) THEN
      RAISE EXCEPTION 'Each approver must record how they verified the change.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_verification_needed';
    END IF;
    NEW.approved_at := pg_catalog.now();
    NEW.active_from := finance.add_working_days(NEW.approved_at, 3);
    NEW.closed_by := NULL;
    NEW.closed_at := NULL;
    NEW.close_reason := NULL;
  ELSIF OLD.status = 'proposed' AND NEW.status = 'rejected' THEN
    IF request.status IS DISTINCT FROM 'rejected' THEN
      RAISE EXCEPTION 'A version is rejected only once its approval request is.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_approval_needed';
    END IF;
    NEW.closed_by := actor;
    NEW.closed_at := pg_catalog.now();
    NEW.close_reason := NULL;
  ELSIF OLD.status = 'proposed' AND NEW.status = 'withdrawn' THEN
    -- With a request, only its own withdrawal withdraws the version; a
    -- version nobody asked approval for is withdrawn by whoever entered it.
    IF (request.status IS NOT NULL AND request.status <> 'withdrawn')
       OR (request.status IS NULL AND actor <> OLD.proposed_by) THEN
      RAISE EXCEPTION 'A waiting version is withdrawn by withdrawing its approval request.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_approval_needed';
    END IF;
    NEW.closed_by := actor;
    NEW.closed_at := pg_catalog.now();
  ELSIF OLD.status = 'approved' AND NEW.status = 'withdrawn' THEN
    -- Anyone who may approve can stop a version during its cooling-off period.
    IF OLD.active_from <= pg_catalog.now() THEN
      RAISE EXCEPTION 'A version can be stopped only during its cooling-off period.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_cooling_off_over';
    END IF;
    NEW.closed_by := actor;
    NEW.closed_at := pg_catalog.now();
    NEW.approved_at := OLD.approved_at;
    NEW.active_from := OLD.active_from;
  ELSE
    RAISE EXCEPTION 'A version cannot go from % to %.', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_transition';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION finance.active_bank_account_version(payee uuid)
  RETURNS uuid
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT v.id
    FROM finance.bank_account_version v
   WHERE v.tenant_id = app.current_tenant_id() AND v.payee_party_id = payee
     AND v.status = 'approved' AND v.active_from <= pg_catalog.now()
   ORDER BY v.active_from DESC, v.id
   LIMIT 1;
END;
