-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0146, up: an instalment of an award can be sent to Payments
-- (ADR 0052), so an instalment keeps its id for as long as it is on the
-- schedule.
--
-- Until now staff replaced a schedule whole, and every save gave every
-- instalment a new id (migration 0132). Payments pays a request that names
-- its source, and the source here is the instalment, so its id has to last.
-- The API now changes the instalments a save changes and leaves the rest;
-- app_api gains UPDATE on the columns staff edit, and the order of a
-- schedule is checked at the end of the transaction so two instalments can
-- swap places.
--
-- requested_at and requested_by say when a member sent the instalment to
-- Payments, and who. While they are set, the instalment's date, amount,
-- basis and condition cannot change, it cannot be deleted by the API, and
-- its own paid date stays empty: Payments holds the date the bank paid, and
-- grants reads it through Payments' contract. Taking an instalment back
-- clears both, once the API has cancelled the request in Payments. Grants
-- never reads a finance table, here or in the API.
--
-- Only the API is refused the delete. No other role deletes instalments
-- yet; one that removes an application's records when their retention ends
-- will not be stopped by an instalment that was sent.

ALTER TABLE grants.payment
  ADD COLUMN requested_at timestamptz,
  ADD COLUMN requested_by uuid,
  ADD CONSTRAINT payment_requested_pair CHECK ((requested_at IS NULL) = (requested_by IS NULL)),
  ADD CONSTRAINT payment_requested_unpaid CHECK (requested_at IS NULL OR paid_on IS NULL),
  ADD CONSTRAINT payment_requested_by_fkey FOREIGN KEY (tenant_id, requested_by)
    REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  DROP CONSTRAINT payment_position_once,
  ADD CONSTRAINT payment_position_once UNIQUE (tenant_id, application_id, position)
    DEFERRABLE INITIALLY DEFERRED;

DROP POLICY deny_update ON grants.payment;
GRANT UPDATE (due_on, amount_minor, basis, condition, paid_on, position, requested_at, requested_by)
   ON grants.payment TO app_api;

CREATE FUNCTION grants.check_payment_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.requested_at IS NOT NULL AND current_user = 'app_api' THEN
      RAISE EXCEPTION 'An instalment sent to Payments cannot be deleted. Take it back first.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_sent';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.application_id, NEW.created_at, NEW.created_by)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.application_id, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'An instalment keeps its application and who added it.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_fixed';
  END IF;
  IF OLD.requested_at IS NOT NULL
     AND (NEW.due_on, NEW.amount_minor, NEW.basis, NEW.condition, NEW.paid_on)
           IS DISTINCT FROM
         (OLD.due_on, OLD.amount_minor, OLD.basis, OLD.condition, OLD.paid_on) THEN
    RAISE EXCEPTION 'An instalment sent to Payments keeps its date, amount, basis and condition.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_sent';
  END IF;
  IF OLD.requested_at IS NOT NULL AND NEW.requested_at IS NOT NULL THEN
    -- Sent once: who sent it and when stay as they are.
    NEW.requested_at := OLD.requested_at;
    NEW.requested_by := OLD.requested_by;
  ELSIF NEW.requested_at IS NOT NULL THEN
    NEW.requested_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_payment_change BEFORE UPDATE OR DELETE ON grants.payment
  FOR EACH ROW EXECUTE FUNCTION grants.check_payment_change();
CREATE INDEX payment_requested_by ON grants.payment (tenant_id, requested_by)
  WHERE requested_by IS NOT NULL;
