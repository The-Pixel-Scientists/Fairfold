-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0563, down: remove charges, entries, the donors' views and the
-- split between capital and what may be spent. Dropping them would lose
-- them, so this refuses, before it changes anything, while any is held.
-- Row-level security hides every tenant's rows from migrator, but validating
-- a check reads every row whatever the policies. Outside development the
-- rollback for this migration is a restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE funds.entry ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE funds.fund_charge ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE funds.charge_rule ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE funds.donor_view ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE funds.accounts_figure
    ADD CONSTRAINT rollback_empty CHECK (capital_minor IS NULL);
  ALTER TABLE funds.fund
    ADD CONSTRAINT rollback_empty CHECK (NOT (keeps_capital OR gifts_to_capital OR ask_donor));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0563 cannot be rolled back while funds holds charges, entries, capital or what donors said: they would be lost.';
END
$refuse$;

DROP TABLE funds.donor_view;
DROP FUNCTION funds.check_donor_view();
DROP TABLE funds.figure_left_out;
DROP TABLE funds.entry;
DROP FUNCTION funds.check_entry();
DROP TABLE funds.fund_charge;
DROP TABLE funds.charge_rule;
ALTER TABLE funds.accounts_figure DROP CONSTRAINT rollback_empty, DROP COLUMN capital_minor;

-- As migration 0409 left it.
CREATE OR REPLACE FUNCTION funds.check_fund()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.closed_at IS NOT NULL AND NEW.closed_at IS NOT NULL
     AND (NEW.name, NEW.code, NEW.type_key, NEW.currency, NEW.description, NEW.restriction,
          NEW.uses, NEW.spend_from, NEW.spend_by)
         IS DISTINCT FROM
         (OLD.name, OLD.code, OLD.type_key, OLD.currency, OLD.description, OLD.restriction,
          OLD.uses, OLD.spend_from, OLD.spend_by) THEN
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
  DROP CONSTRAINT fund_gifts_to_capital,
  DROP COLUMN keeps_capital,
  DROP COLUMN gifts_to_capital,
  DROP COLUMN ask_donor;
