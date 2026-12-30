-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0591, up: whether gifts add to a fund's capital can change from a
-- day (ADR 0133), so what is changed today leaves the statements already given
-- to a donor as they were. Migration 0563 kept one answer for every gift the
-- fund had ever had.

ALTER TABLE funds.fund
  -- The days the answer changed, the earliest first. gifts_to_capital is the
  -- answer since the last of them, and each one before it is the opposite of
  -- the next. Empty while one answer covers every gift.
  ADD COLUMN gifts_to_capital_changed_on date[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT fund_gifts_changed_capital
    CHECK (keeps_capital OR cardinality(gifts_to_capital_changed_on) = 0),
  ADD CONSTRAINT fund_gifts_changed_days
    CHECK (array_position(gifts_to_capital_changed_on, NULL) IS NULL
           AND cardinality(gifts_to_capital_changed_on) <= 100);
GRANT INSERT (gifts_to_capital_changed_on), UPDATE (gifts_to_capital_changed_on)
   ON funds.fund TO app_api;

-- As in migration 0563, with the column above.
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
          NEW.ask_donor, NEW.gifts_to_capital_changed_on)
         IS DISTINCT FROM
         (OLD.name, OLD.code, OLD.type_key, OLD.currency, OLD.description, OLD.restriction,
          OLD.uses, OLD.spend_from, OLD.spend_by, OLD.keeps_capital, OLD.gifts_to_capital,
          OLD.ask_donor, OLD.gifts_to_capital_changed_on) THEN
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
