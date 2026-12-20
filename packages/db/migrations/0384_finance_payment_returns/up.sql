-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0384, up: a payment the bank sends back (issue 285).
--
-- A paid request can be marked returned: the day the money came back, why,
-- and a short note, with who recorded it and when. Its paid date stays,
-- because the money did go out that day; the ledger shows it going out and
-- coming back. A returned request no longer counts as the source's request,
-- so the API asks for the same payment again in the same transaction, as a
-- new request whose again_of names the one that came back. That request
-- waits for a run like any other.
--
-- A return recorded in error is undone while the request that pays it again
-- is still waiting: the API cancels that request first, then the returned
-- one goes back to paid and its return is cleared. The trigger refuses the
-- undo while a request that pays it again is live.
--
-- Only the API changes these, as the member of the session.

ALTER TABLE finance.payment_request
  ADD COLUMN returned_on date,
  ADD COLUMN returned_reason text
    CONSTRAINT payment_request_returned_reason CHECK (returned_reason IN
      ('account_closed', 'account_details', 'name_mismatch', 'refused', 'other')),
  ADD COLUMN returned_note text NOT NULL DEFAULT ''
    CONSTRAINT payment_request_returned_note CHECK (char_length(returned_note) <= 500),
  ADD COLUMN returned_by uuid,
  ADD COLUMN returned_at timestamptz,
  ADD COLUMN again_of uuid,
  ADD CONSTRAINT payment_request_returned_by_fkey FOREIGN KEY (tenant_id, returned_by)
    REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT payment_request_again_of_fkey FOREIGN KEY (tenant_id, again_of)
    REFERENCES finance.payment_request (tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE finance.payment_request DROP CONSTRAINT payment_request_status_check,
  ADD CONSTRAINT payment_request_status_check
    CHECK (status IN ('requested', 'paid', 'returned', 'cancelled'));

ALTER TABLE finance.payment_request DROP CONSTRAINT payment_request_closed,
  ADD CONSTRAINT payment_request_closed CHECK (
    (status IN ('paid', 'returned')) = (paid_on IS NOT NULL)
    AND (status = 'cancelled') = (cancelled_at IS NOT NULL)
    AND (cancelled_at IS NULL) = (cancelled_by IS NULL)),
  ADD CONSTRAINT payment_request_returned CHECK (
    (status = 'returned') = (returned_on IS NOT NULL)
    AND (returned_on IS NULL) = (returned_reason IS NULL)
    AND (returned_on IS NULL) = (returned_by IS NULL)
    AND (returned_on IS NULL) = (returned_at IS NULL)
    AND (returned_on IS NOT NULL OR returned_note = '')
    AND (returned_on IS NULL OR returned_on >= paid_on));

-- One live request for each source: a cancelled or returned one may be asked for again.
DROP INDEX finance.payment_request_source_once;
CREATE UNIQUE INDEX payment_request_source_once
  ON finance.payment_request (tenant_id, source_module, source_kind, source_id)
  WHERE status NOT IN ('cancelled', 'returned');
CREATE INDEX payment_request_again_of ON finance.payment_request (tenant_id, again_of)
  WHERE again_of IS NOT NULL;
CREATE INDEX payment_request_returned_by ON finance.payment_request (tenant_id, returned_by)
  WHERE returned_by IS NOT NULL;
CREATE INDEX payment_request_returned_on ON finance.payment_request (tenant_id, returned_on)
  WHERE status = 'returned';

-- A request made again pays the same payee the same amount for the same
-- source as the returned request it names.
CREATE FUNCTION finance.check_payment_request_again()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.again_of IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'A payment request belongs to the tenant of this session.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM FROM finance.payment_request r
   WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.again_of AND r.status = 'returned'
     AND r.payee_party_id = NEW.payee_party_id AND r.amount_minor = NEW.amount_minor
     AND r.currency = NEW.currency AND r.source_module = NEW.source_module
     AND r.source_kind = NEW.source_kind AND r.source_id = NEW.source_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A payment made again pays what came back from the bank.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_again';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_payment_request_again BEFORE INSERT ON finance.payment_request
  FOR EACH ROW EXECUTE FUNCTION finance.check_payment_request_again();

-- A request closes: paid with the run that holds it, on that run's date, or
-- cancelled while no run holds it. A paid one can come back from the bank,
-- and a return can be undone while nothing pays it again.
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
      NEW.source_module, NEW.source_kind, NEW.source_id, NEW.requested_by, NEW.requested_at,
      NEW.again_of)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.payee_party_id, OLD.amount_minor, OLD.currency, OLD.due_on,
      OLD.source_module, OLD.source_kind, OLD.source_id, OLD.requested_by, OLD.requested_at,
      OLD.again_of) THEN
    RAISE EXCEPTION 'A payment request keeps its payee, amount, date and source.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_fixed';
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'paid' AND NEW.status = 'returned' THEN
    IF NEW.paid_on IS DISTINCT FROM OLD.paid_on OR NEW.returned_on IS NULL
       OR NEW.returned_reason IS NULL THEN
      RAISE EXCEPTION 'A payment comes back on a day, for a reason, and keeps the day it was paid.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_returned';
    END IF;
    NEW.returned_by := finance.acting_member(false);
    NEW.returned_at := pg_catalog.now();
    RETURN NEW;
  END IF;
  IF OLD.status = 'returned' AND NEW.status = 'paid' THEN
    IF EXISTS (SELECT FROM finance.payment_request a
                WHERE a.tenant_id = OLD.tenant_id AND a.again_of = OLD.id
                  AND a.status <> 'cancelled') THEN
      RAISE EXCEPTION 'A return stands while a payment made again is live.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_paid_again';
    END IF;
    IF NEW.paid_on IS DISTINCT FROM OLD.paid_on THEN
      RAISE EXCEPTION 'A payment keeps the day it was paid.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_fixed';
    END IF;
    NEW.returned_on := NULL;
    NEW.returned_reason := NULL;
    NEW.returned_note := '';
    NEW.returned_by := NULL;
    NEW.returned_at := NULL;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'A paid or cancelled payment request never changes.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_final';
  END IF;
  IF (NEW.returned_on, NEW.returned_reason, NEW.returned_note, NEW.returned_by, NEW.returned_at)
     IS DISTINCT FROM
     (OLD.returned_on, OLD.returned_reason, OLD.returned_note, OLD.returned_by, OLD.returned_at) THEN
    RAISE EXCEPTION 'Only a paid payment comes back from the bank.'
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
  ELSIF NEW.status = 'returned' THEN
    RAISE EXCEPTION 'Only a paid payment comes back from the bank.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_final';
  ELSIF (NEW.paid_on, NEW.cancelled_by, NEW.cancelled_at) IS DISTINCT FROM
        (OLD.paid_on, OLD.cancelled_by, OLD.cancelled_at) THEN
    RAISE EXCEPTION 'Only a change of status closes a payment request.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_fixed';
  END IF;
  RETURN NEW;
END
$function$;

-- A new request starts with no return.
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
  NEW.returned_on := NULL;
  NEW.returned_reason := NULL;
  NEW.returned_note := '';
  NEW.returned_by := NULL;
  NEW.returned_at := NULL;
  RETURN NEW;
END
$function$;

GRANT INSERT (again_of), UPDATE (returned_on, returned_reason, returned_note)
   ON finance.payment_request TO app_api;
