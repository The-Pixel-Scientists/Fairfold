-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0291, up: grants and payments in more than one currency (#144).
--
-- A funder has a base currency, the one totals are given in, and the
-- currencies it awards in. Every amount already carries its ISO 4217 code
-- beside its minor units (ADR 0016); until now the code could only be GBP.
-- It may now be any three-letter code: the API keeps to the currencies
-- Fairfold knows the minor unit of.
--
-- A round is in one currency, fixed once applications start, and everything
-- about its applications (budgets, the award, payments, spend) is in it.
--
-- An amount reaches the base currency only by a rate someone recorded. Rates
-- are kept as a history, never changed: a new rate is a new row from the day
-- it takes effect. A payment request records the base currency, the rate it
-- used and the base-currency amount when it is made, so commitments, the
-- ledger and reports can total across currencies; a request in the base
-- currency records no rate and the same amount. A payment run pays one
-- currency.

ALTER TABLE app.tenant
  ADD COLUMN base_currency text NOT NULL DEFAULT 'GBP'
    CONSTRAINT tenant_base_currency CHECK (base_currency ~ '^[A-Z]{3}$'),
  ADD COLUMN award_currencies text[] NOT NULL DEFAULT ARRAY['GBP']
    CONSTRAINT tenant_award_currencies CHECK (
      cardinality(award_currencies) BETWEEN 1 AND 20
      AND array_position(award_currencies, NULL) IS NULL
      AND array_to_string(award_currencies, ',') ~ '^[A-Z]{3}(,[A-Z]{3})*$');
GRANT UPDATE (base_currency, award_currencies) ON app.tenant TO app_api;

CREATE TABLE app.exchange_rate (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  currency text NOT NULL CONSTRAINT exchange_rate_currency CHECK (currency ~ '^[A-Z]{3}$'),
  base_currency text NOT NULL
    CONSTRAINT exchange_rate_base_currency CHECK (base_currency ~ '^[A-Z]{3}$'),
  -- Units of the base currency one unit of `currency` buys.
  rate numeric(18, 8) NOT NULL CONSTRAINT exchange_rate_rate CHECK (rate > 0),
  effective_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  CONSTRAINT exchange_rate_other CHECK (currency <> base_currency),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('app.exchange_rate');
SELECT app.deny_command('app.exchange_rate', 'UPDATE');
SELECT app.deny_command('app.exchange_rate', 'DELETE');
CREATE INDEX exchange_rate_latest
  ON app.exchange_rate (tenant_id, currency, base_currency, effective_on DESC, created_at DESC);
CREATE INDEX exchange_rate_created_by ON app.exchange_rate (tenant_id, created_by);
CREATE TRIGGER set_created_at BEFORE INSERT ON app.exchange_rate
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, INSERT (tenant_id, currency, base_currency, rate, effective_on, created_by)
  ON app.exchange_rate TO app_api;

-- Any currency code, where only pounds were allowed.
ALTER TABLE grants.round DROP CONSTRAINT round_currency_check,
  ADD CONSTRAINT round_currency_check CHECK (currency ~ '^[A-Z]{3}$');
GRANT UPDATE (currency) ON grants.round TO app_api;
ALTER TABLE grants.decision DROP CONSTRAINT decision_currency_check,
  ADD CONSTRAINT decision_currency_check CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE finance.payment_request DROP CONSTRAINT payment_request_currency_check,
  ADD CONSTRAINT payment_request_currency_check CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE finance.payment_run_item DROP CONSTRAINT payment_run_item_currency_check,
  ADD CONSTRAINT payment_run_item_currency_check CHECK (currency ~ '^[A-Z]{3}$');
-- A delegation's ceiling is in the funder's base currency.
ALTER TABLE governance.delegation_rule DROP CONSTRAINT delegation_rule_currency_check,
  ADD CONSTRAINT delegation_rule_currency_check CHECK (currency ~ '^[A-Z]{3}$');
-- A rule's ceiling is in the funder's base currency as it was when the rule was set.
GRANT INSERT (currency), UPDATE (currency) ON governance.delegation_rule TO app_api;

-- A decision's award is in its round's currency.
CREATE FUNCTION grants.check_decision_currency()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  -- An application this session cannot see is left to the foreign key and row-level security.
  IF NEW.currency IS NOT NULL AND EXISTS (
       SELECT FROM grants.application a
         JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
        WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.application_id
          AND r.currency <> NEW.currency) THEN
    RAISE EXCEPTION 'An award is in the currency of its round.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_round_currency';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_decision_currency BEFORE INSERT OR UPDATE OF currency ON grants.decision
  FOR EACH ROW EXECUTE FUNCTION grants.check_decision_currency();

-- A round's currency changes only while it has no application.
CREATE FUNCTION grants.keep_round_currency()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.currency IS DISTINCT FROM OLD.currency AND EXISTS (
       SELECT FROM grants.application a
        WHERE a.tenant_id = NEW.tenant_id AND a.round_id = NEW.id) THEN
    RAISE EXCEPTION 'A round keeps its currency once applications have started.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'round_currency_fixed';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_round_currency BEFORE UPDATE OF currency ON grants.round
  FOR EACH ROW EXECUTE FUNCTION grants.keep_round_currency();

-- The base-currency amount of a payment request, fixed when it is made.
ALTER TABLE finance.payment_request
  ADD COLUMN base_currency text CONSTRAINT payment_request_base_currency
    CHECK (base_currency ~ '^[A-Z]{3}$'),
  ADD COLUMN rate numeric(18, 8) CONSTRAINT payment_request_rate CHECK (rate > 0),
  ADD COLUMN base_amount_minor bigint CONSTRAINT payment_request_base_amount
    CHECK (base_amount_minor BETWEEN 0 AND 100000000000000);
-- Every request so far is in pounds, the base of every tenant so far. The
-- owner reads past row-level security only for this one statement, so the
-- backfill reaches every tenant's rows; it is forced again straight after.
-- The guard that keeps paid and cancelled requests as they were steps aside
-- for the same statement: the new columns only restate the amount.
ALTER TABLE finance.payment_request NO FORCE ROW LEVEL SECURITY;
ALTER TABLE finance.payment_request DISABLE TRIGGER check_payment_request_update;
UPDATE finance.payment_request
   SET base_currency = currency, base_amount_minor = amount_minor;
ALTER TABLE finance.payment_request ENABLE TRIGGER check_payment_request_update;
ALTER TABLE finance.payment_request FORCE ROW LEVEL SECURITY;
ALTER TABLE finance.payment_request
  ALTER COLUMN base_currency SET NOT NULL,
  ALTER COLUMN base_amount_minor SET NOT NULL,
  ADD CONSTRAINT payment_request_in_base CHECK (
    CASE WHEN currency = base_currency
      THEN rate IS NULL AND base_amount_minor = amount_minor
      ELSE rate IS NOT NULL END);
GRANT INSERT (base_currency, rate, base_amount_minor) ON finance.payment_request TO app_api;

CREATE FUNCTION finance.keep_payment_request_base()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.base_currency, NEW.rate, NEW.base_amount_minor)
     IS DISTINCT FROM (OLD.base_currency, OLD.rate, OLD.base_amount_minor) THEN
    RAISE EXCEPTION 'A payment request keeps the rate it was made with.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_request_fixed';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_payment_request_base BEFORE UPDATE ON finance.payment_request
  FOR EACH ROW EXECUTE FUNCTION finance.keep_payment_request_base();

-- A request made in the base currency needs no rate: one that names no base
-- takes the tenant's, and its amount as the base amount. A request in
-- another currency must bring its rate and base amount, or NOT NULL refuses it.
CREATE FUNCTION finance.fill_payment_request_base()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.base_currency IS NULL THEN
    SELECT t.base_currency INTO NEW.base_currency FROM app.tenant t WHERE t.id = NEW.tenant_id;
  END IF;
  IF NEW.base_amount_minor IS NULL AND NEW.currency = NEW.base_currency THEN
    NEW.base_amount_minor := NEW.amount_minor;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER fill_payment_request_base BEFORE INSERT ON finance.payment_request
  FOR EACH ROW EXECUTE FUNCTION finance.fill_payment_request_base();

-- A payment run pays one currency, chosen when it is made.
ALTER TABLE finance.payment_run
  ADD COLUMN currency text NOT NULL DEFAULT 'GBP'
    CONSTRAINT payment_run_currency CHECK (currency ~ '^[A-Z]{3}$');
GRANT INSERT (currency) ON finance.payment_run TO app_api;

CREATE FUNCTION finance.check_run_currency()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  -- Runs after check_payment_run_item_insert, which copies the request's currency.
  IF NOT EXISTS (SELECT FROM finance.payment_run r
                  WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.run_id
                    AND r.currency = NEW.currency) THEN
    RAISE EXCEPTION 'A payment run pays one currency.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_run_item_currency';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_run_currency BEFORE INSERT ON finance.payment_run_item
  FOR EACH ROW EXECUTE FUNCTION finance.check_run_currency();
