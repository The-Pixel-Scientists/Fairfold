-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0304, down: drops repayments, and the kind of a variation.

DROP TABLE grants.repayment;
DROP FUNCTION grants.check_repayment_change();

CREATE OR REPLACE FUNCTION grants.check_variation_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'A settled variation does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'variation_settled_fixed';
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.application_id, NEW.reason, NEW.award_before_minor,
      NEW.award_after_minor, NEW.payments, NEW.approval_request_id, NEW.created_at,
      NEW.created_by)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.application_id, OLD.reason, OLD.award_before_minor,
      OLD.award_after_minor, OLD.payments, OLD.approval_request_id, OLD.created_at,
      OLD.created_by) THEN
    RAISE EXCEPTION 'A variation keeps what it asked for.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'variation_fixed';
  END IF;
  -- Settling is the change of status; the database sets when.
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.settled_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

REVOKE INSERT (kind) ON grants.variation FROM app_api;
ALTER TABLE grants.variation
  DROP CONSTRAINT variation_kind_amount,
  DROP COLUMN kind;
