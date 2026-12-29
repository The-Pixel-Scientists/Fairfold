-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0507, down: no small donations. This refuses, before it changes
-- anything, while any is on a claim. Outside development the rollback is a
-- restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE fundraising.small_line ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0507 cannot be rolled back while small donations are on a claim: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

CREATE OR REPLACE FUNCTION fundraising.check_gift_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status = 'voided' AND NEW.status <> 'voided' THEN
    RAISE EXCEPTION 'A gift that was taken out stays out.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'gift_is_voided';
  END IF;
  IF OLD.status = 'recorded' AND NEW.status = 'voided' THEN
    NEW.voided_at := pg_catalog.now();
  END IF;
  IF (NEW.received_on, NEW.amount_minor, NEW.currency, NEW.benefit_minor, NEW.gift_aid_bar)
     IS DISTINCT FROM
     (OLD.received_on, OLD.amount_minor, OLD.currency, OLD.benefit_minor, OLD.gift_aid_bar)
     AND EXISTS (SELECT FROM fundraising.claim_line l
                  WHERE l.tenant_id = OLD.tenant_id AND l.gift_id = OLD.id) THEN
    RAISE EXCEPTION 'A gift on a Gift Aid claim does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'gift_is_claimed';
  END IF;
  RETURN NEW;
END
$function$;

DROP TRIGGER check_line_not_small ON fundraising.claim_line;
DROP FUNCTION fundraising.check_line_not_small();
DROP TABLE fundraising.small_line;
DROP FUNCTION fundraising.check_small_line();
ALTER TABLE fundraising.settings DROP COLUMN small_donations;
