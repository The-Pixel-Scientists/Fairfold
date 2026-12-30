-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0591, down: one answer for every gift again. Dropping the days
-- would change what past statements say, so this refuses while any is held.
-- Validating a check reads every tenant's rows, which row-level security hides
-- from migrator. Outside development the rollback for this migration is a
-- restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE funds.fund
    ADD CONSTRAINT rollback_empty CHECK (cardinality(gifts_to_capital_changed_on) = 0);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0591 cannot be rolled back while a fund has a day its gifts began or stopped adding to the capital: it would be lost.';
END
$refuse$;

-- As migration 0563 left it.
CREATE OR REPLACE FUNCTION funds.check_fund()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.closed_at IS NOT NULL AND NEW.closed_at IS NOT NULL
     AND (NEW.name, NEW.code, NEW.type_key, NEW.currency, NEW.description, NEW.restriction,
          NEW.uses, NEW.spend_from, NEW.spend_by, NEW.keeps_capital, NEW.gifts_to_capital,
          NEW.ask_donor)
         IS DISTINCT FROM
         (OLD.name, OLD.code, OLD.type_key, OLD.currency, OLD.description, OLD.restriction,
          OLD.uses, OLD.spend_from, OLD.spend_by, OLD.keeps_capital, OLD.gifts_to_capital,
          OLD.ask_donor) THEN
    RAISE EXCEPTION 'A closed fund does not change. Open it again first.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fund_closed';
  END IF;
  IF NEW.closed_at IS NOT NULL AND OLD.closed_at IS NULL THEN
    IF EXISTS (SELECT FROM funds.budget_move m
                WHERE m.tenant_id = NEW.tenant_id AND m.status = 'requested'
                  AND NEW.id IN (m.from_fund_id, m.to_fund_id)) THEN
      RAISE EXCEPTION 'A fund with a move waiting does not close.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fund_move_waiting';
    END IF;
    NEW.closed_at := pg_catalog.now();
  ELSIF NEW.closed_at IS NOT NULL THEN
    NEW.closed_at := OLD.closed_at;
  END IF;
  RETURN NEW;
END
$function$;

ALTER TABLE funds.fund
  DROP CONSTRAINT rollback_empty,
  DROP CONSTRAINT fund_gifts_changed_capital,
  DROP CONSTRAINT fund_gifts_changed_days,
  DROP COLUMN gifts_to_capital_changed_on;
