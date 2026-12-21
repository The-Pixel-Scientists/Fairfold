-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0322, up: bank details outside the UK. A payee's account is one
-- of three kinds:
--
--   uk             a sort code and an 8-digit account number, as before;
--   iban           an IBAN, with the bank's BIC where the payer's bank
--                  needs one (most of Europe, the Middle East and beyond);
--   international  an account number with the bank's BIC (SWIFT code) and,
--                  where the country uses one, a national bank code such as
--                  a US routing number or an Indian IFSC.
--
-- Every kind keeps the account's identifier in account_number, sealed by the
-- server as before: the sort code's digits for uk, the whole IBAN for iban,
-- the account number for international. So deleting the details still
-- clears account_number, and the trigger clears the rest. bank_code is
-- sealed like the other details. The BIC names a bank, not a person, so it
-- is kept in the clear, and cleared with the details. country is the
-- ISO 3166-1 code of the bank, kept after deletion for reporting.
--
-- A Confirmation of Payee check is a UK service, so only uk details take a
-- result. Each existing version is uk, with country GB, and those are the
-- defaults.

ALTER TABLE finance.bank_account_version
  ADD COLUMN kind text NOT NULL DEFAULT 'uk' CONSTRAINT bank_account_version_kind_check
    CHECK (kind IN ('uk', 'iban', 'international')),
  -- Filled by the default, not by an UPDATE: the table's row-level security
  -- is forced, so an UPDATE here sees no tenant's rows, and a database with
  -- bank details in it then refused the NOT NULL (the demo, 21 Dec).
  ADD COLUMN country text NOT NULL DEFAULT 'GB' CONSTRAINT bank_account_version_country_check
    CHECK (country ~ '^[A-Z]{2}$'),
  ADD COLUMN bic text CONSTRAINT bank_account_version_bic_check
    CHECK (bic ~ '^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$'),
  ADD COLUMN bank_code bytea CONSTRAINT bank_account_version_bank_code_size
    CHECK (octet_length(bank_code) BETWEEN 29 AND 128);

ALTER TABLE finance.bank_account_version
  DROP CONSTRAINT bank_account_version_last4,
  ADD CONSTRAINT bank_account_version_last4 CHECK (account_last4 ~ '^[0-9A-Z]{4}$'),
  DROP CONSTRAINT bank_account_version_details,
  -- The details are all there, or all deleted at a time on record, and the
  -- ones there are the ones the kind needs.
  ADD CONSTRAINT bank_account_version_details CHECK (
    (details_deleted_at IS NULL) = (account_name IS NOT NULL)
    AND (details_deleted_at IS NULL) = (account_number IS NOT NULL)
    AND (details_deleted_at IS NULL) = (key_version IS NOT NULL)
    AND (details_deleted_at IS NULL) = (account_last4 IS NOT NULL)
    AND (details_deleted_at IS NULL) = (fingerprint IS NOT NULL)
    AND (details_deleted_at IS NULL OR (sort_code IS NULL AND roll_number IS NULL
                                        AND cop_name IS NULL AND bic IS NULL
                                        AND bank_code IS NULL))
    AND (details_deleted_at IS NOT NULL OR CASE kind
          WHEN 'uk' THEN sort_code IS NOT NULL AND country = 'GB' AND bic IS NULL
                         AND bank_code IS NULL
          WHEN 'iban' THEN sort_code IS NULL AND roll_number IS NULL AND bank_code IS NULL
          ELSE sort_code IS NULL AND roll_number IS NULL AND bic IS NOT NULL
        END)),
  -- Confirmation of Payee is a UK check.
  ADD CONSTRAINT bank_account_version_cop_uk CHECK (
    kind = 'uk' OR cop_result IN ('not_checked', 'unavailable'));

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

  -- Deleting the details keeps the row with its ids, status and codes.
  IF OLD.details_deleted_at IS NULL AND NEW.account_number IS NULL THEN
    IF OLD.status NOT IN ('rejected', 'withdrawn') OR NEW.status IS DISTINCT FROM OLD.status THEN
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

GRANT INSERT (kind, country, bic, bank_code) ON finance.bank_account_version TO app_api;
