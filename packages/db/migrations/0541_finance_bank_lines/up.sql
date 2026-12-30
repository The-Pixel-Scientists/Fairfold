-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0541, up: payments seen leaving the bank (ADR 0122).
--
-- A member matches the lines of a bank's own export to the payments a run
-- paid. The file is read in their browser, and only a line they match is
-- kept.
--
-- - finance.bank_line: the day the bank says the money left, how much, who
--   matched it and when. The bank's own words are not kept: they name
--   payees, and often people paid for other things.
-- - finance.bank_line_payment: the payments that line paid. One line may pay
--   a whole run, where the bank takes a run as a single sum. A payment is
--   matched to one line at most.
--
-- A match says what the bank did. It changes no payment, run, paid date or
-- fund. Undoing one deletes both rows, and the audit log keeps what they
-- said. Only a payment recorded as paid is matched; one the bank sent back
-- later still left it first.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

CREATE TABLE finance.bank_line (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  left_on date NOT NULL
    CONSTRAINT bank_line_left_on CHECK (left_on >= DATE '2000-01-01'),
  amount_minor bigint NOT NULL
    CONSTRAINT bank_line_amount CHECK (amount_minor > 0),
  currency char(3) NOT NULL
    CONSTRAINT bank_line_currency CHECK (currency ~ '^[A-Z]{3}$'),
  matched_by uuid NOT NULL,
  matched_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, matched_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX bank_line_left_on ON finance.bank_line (tenant_id, left_on);
CREATE INDEX bank_line_matched_by ON finance.bank_line (tenant_id, matched_by);
SELECT app.enable_tenant_rls('finance.bank_line');
SELECT app.deny_command('finance.bank_line', 'UPDATE');

CREATE TABLE finance.bank_line_payment (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL,
  payment_request_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT bank_line_payment_once UNIQUE (tenant_id, payment_request_id),
  FOREIGN KEY (tenant_id, line_id) REFERENCES finance.bank_line (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, payment_request_id)
    REFERENCES finance.payment_request (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX bank_line_payment_line ON finance.bank_line_payment (tenant_id, line_id);
SELECT app.enable_tenant_rls('finance.bank_line_payment');
SELECT app.deny_command('finance.bank_line_payment', 'UPDATE');

-- The session's own member matches a line.
CREATE FUNCTION finance.check_bank_line()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.matched_by IS DISTINCT FROM finance.acting_member(false) THEN
    RAISE EXCEPTION 'Only the member of this session can match a bank line.'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'finance_actor';
  END IF;
  NEW.matched_at := pg_catalog.now();
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_bank_line BEFORE INSERT ON finance.bank_line
  FOR EACH ROW EXECUTE FUNCTION finance.check_bank_line();

-- Money only leaves the bank for a payment that a run has paid.
CREATE FUNCTION finance.check_bank_line_payment()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'A bank line belongs to the tenant of this session.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM FROM finance.payment_request r
   WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.payment_request_id
     AND r.status IN ('paid', 'returned');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A bank line is matched to payments recorded as paid.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_line_payment_paid';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_bank_line_payment BEFORE INSERT ON finance.bank_line_payment
  FOR EACH ROW EXECUTE FUNCTION finance.check_bank_line_payment();

GRANT SELECT, DELETE,
      INSERT (tenant_id, left_on, amount_minor, currency, matched_by)
   ON finance.bank_line TO app_api;
GRANT SELECT, DELETE,
      INSERT (tenant_id, line_id, payment_request_id)
   ON finance.bank_line_payment TO app_api;
-- A subject access request lists the matches of the payments to a person.
GRANT SELECT ON finance.bank_line_payment TO app_worker;
