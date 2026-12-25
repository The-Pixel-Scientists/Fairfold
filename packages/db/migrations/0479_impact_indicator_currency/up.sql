-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0479, up: an indicator of money says which currency its figures
-- are in. Until now every one was in pounds, whatever the organisation's
-- base currency (#144). A new one is in the base currency, and keeps it: a
-- base currency that changes later never turns a figure already recorded
-- into another amount.
--
-- The table's own trigger sets the currency, from the unit, so no role is
-- given the right to write it.
--
-- Every figure so far was asked for in pounds, on a screen or in a form that
-- took no other currency, so every indicator so far stays in pounds.

ALTER TABLE impact.indicator
  ADD COLUMN currency text
    CONSTRAINT indicator_currency_code CHECK (currency ~ '^[A-Z]{3}$');

-- The owner reads and writes past row-level security only for this one
-- statement, so it reaches every tenant's indicators, and the guard on
-- archived frameworks steps aside for it: the currency only restates what
-- the figures have always been in.
ALTER TABLE impact.indicator NO FORCE ROW LEVEL SECURITY;
ALTER TABLE impact.indicator DISABLE TRIGGER refuse_archived;
ALTER TABLE impact.indicator DISABLE TRIGGER set_updated_at;
UPDATE impact.indicator SET currency = 'GBP' WHERE unit = 'money';
ALTER TABLE impact.indicator ENABLE TRIGGER set_updated_at;
ALTER TABLE impact.indicator ENABLE TRIGGER refuse_archived;
ALTER TABLE impact.indicator FORCE ROW LEVEL SECURITY;

ALTER TABLE impact.indicator
  ADD CONSTRAINT indicator_currency_unit CHECK ((currency IS NOT NULL) = (unit = 'money'));

CREATE FUNCTION impact.set_indicator_currency()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.unit = OLD.unit THEN
    NEW.currency := OLD.currency;
  ELSIF NEW.unit = 'money' THEN
    SELECT t.base_currency INTO NEW.currency FROM app.tenant t WHERE t.id = NEW.tenant_id;
  ELSE
    NEW.currency := NULL;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER set_currency BEFORE INSERT OR UPDATE ON impact.indicator
  FOR EACH ROW EXECUTE FUNCTION impact.set_indicator_currency();
