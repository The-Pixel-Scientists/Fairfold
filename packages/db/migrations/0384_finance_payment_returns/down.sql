-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0384, down: a paid payment is paid for good again (migration
-- 0144). Requests made again after a return are cancelled-looking history
-- the older schema cannot hold, so this refuses to run while any request
-- came back or was made again.

DO $do$
BEGIN
  IF EXISTS (SELECT FROM finance.payment_request
              WHERE status = 'returned' OR again_of IS NOT NULL) THEN
    RAISE EXCEPTION 'Payments came back from the bank: migration 0384 cannot be undone.';
  END IF;
END
$do$;

REVOKE INSERT (again_of), UPDATE (returned_on, returned_reason, returned_note)
    ON finance.payment_request FROM app_api;

CREATE OR REPLACE FUNCTION finance.check_payment_request_insert()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.requested_by IS DISTINCT FROM finance.acting_member(false) THEN
    RAISE EXCEPTION 'Only the member of this session can ask for a payment.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'finance_actor';
  END IF;
  NEW.status := 'requested';
  NEW.requested_at := pg_catalog.now();
  NEW.paid_on := NULL;
  NEW.cancelled_by := NULL;
  NEW.cancelled_at := NULL;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION finance.check_payment_request_update()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  run_paid_on date;
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.payee_party_id, NEW.amount_minor, NEW.currency, NEW.due_on,
      NEW.source_module, NEW.source_kind, NEW.source_id, NEW.requested_by, NEW.requested_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.payee_party_id, OLD.amount_minor, OLD.currency, OLD.due_on,
      OLD.source_module, OLD.source_kind, OLD.source_id, OLD.requested_by, OLD.requested_at) THEN
    RAISE EXCEPTION 'A payment request keeps its payee, amount, date and source.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_fixed';
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'A paid or cancelled payment request never changes.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_final';
  END IF;
  IF NEW.status = 'paid' THEN
    SELECT r.paid_on INTO run_paid_on
      FROM finance.payment_run_item i
      JOIN finance.payment_run r ON r.tenant_id = i.tenant_id AND r.id = i.run_id
     WHERE i.tenant_id = NEW.tenant_id AND i.request_id = NEW.id AND r.status = 'paid';
    IF run_paid_on IS NULL THEN
      RAISE EXCEPTION 'A request is paid only by a paid run that holds it.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_paid_by_run';
    END IF;
    NEW.paid_on := run_paid_on;
    NEW.cancelled_by := NULL;
    NEW.cancelled_at := NULL;
  ELSIF NEW.status = 'cancelled' THEN
    IF EXISTS (SELECT FROM finance.payment_run_item i
                WHERE i.tenant_id = NEW.tenant_id AND i.request_id = NEW.id) THEN
      RAISE EXCEPTION 'A request in a payment run cannot be cancelled.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_in_run';
    END IF;
    NEW.cancelled_by := finance.acting_member(false);
    NEW.cancelled_at := pg_catalog.now();
    NEW.paid_on := NULL;
  ELSIF (NEW.paid_on, NEW.cancelled_by, NEW.cancelled_at) IS DISTINCT FROM
        (OLD.paid_on, OLD.cancelled_by, OLD.cancelled_at) THEN
    RAISE EXCEPTION 'Only a change of status closes a payment request.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_fixed';
  END IF;
  RETURN NEW;
END
$function$;

DROP TRIGGER check_payment_request_again ON finance.payment_request;
DROP FUNCTION finance.check_payment_request_again();

DROP INDEX finance.payment_request_returned_on;
DROP INDEX finance.payment_request_returned_by;
DROP INDEX finance.payment_request_again_of;
DROP INDEX finance.payment_request_source_once;
CREATE UNIQUE INDEX payment_request_source_once
  ON finance.payment_request (tenant_id, source_module, source_kind, source_id)
  WHERE status <> 'cancelled';

ALTER TABLE finance.payment_request DROP CONSTRAINT payment_request_returned,
  DROP CONSTRAINT payment_request_closed,
  ADD CONSTRAINT payment_request_closed CHECK (
    (status = 'paid') = (paid_on IS NOT NULL)
    AND (status = 'cancelled') = (cancelled_at IS NOT NULL)
    AND (cancelled_at IS NULL) = (cancelled_by IS NULL)),
  DROP CONSTRAINT payment_request_status_check,
  ADD CONSTRAINT payment_request_status_check
    CHECK (status IN ('requested', 'paid', 'cancelled'));

ALTER TABLE finance.payment_request
  DROP CONSTRAINT payment_request_again_of_fkey,
  DROP CONSTRAINT payment_request_returned_by_fkey,
  DROP COLUMN again_of,
  DROP COLUMN returned_at,
  DROP COLUMN returned_by,
  DROP COLUMN returned_note,
  DROP COLUMN returned_reason,
  DROP COLUMN returned_on;
