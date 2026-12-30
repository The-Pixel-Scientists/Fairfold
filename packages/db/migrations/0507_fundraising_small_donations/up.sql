-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0507, up: small donations in cash or by contactless card, which
-- a charity can claim on with no declaration (ADR 0104). They go on the same
-- claim to HMRC as Gift Aid does.
--
-- - fundraising.small_line: part or all of a gift on a claim as a small
--   donation, or what a claim gives back for one paid back since. A tax year
--   has a limit, so a claim can take part of a gift and a later one the rest.
-- - fundraising.settings.small_donations: whether the charity claims on
--   them, and which ways of giving count.

ALTER TABLE fundraising.settings
  ADD COLUMN small_donations jsonb NOT NULL
    DEFAULT '{"on": false, "methods": ["cash"], "collections": []}'
    CONSTRAINT settings_small_donations CHECK (
      jsonb_typeof(small_donations) = 'object' AND octet_length(small_donations::text) <= 8192);
GRANT INSERT (small_donations), UPDATE (small_donations) ON fundraising.settings TO app_api;

CREATE TABLE fundraising.small_line (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL,
  gift_id uuid NOT NULL,
  kind text NOT NULL CONSTRAINT small_line_kind CHECK (kind IN ('gift', 'adjustment')),
  amount_minor bigint NOT NULL
    CONSTRAINT small_line_amount_minor CHECK (amount_minor BETWEEN 1 AND 100000000000),
  given_on date NOT NULL
    CONSTRAINT small_line_given_on CHECK (given_on >= DATE '1900-01-01' AND given_on < DATE '2101-01-01'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT small_line_once UNIQUE (tenant_id, claim_id, gift_id, kind),
  FOREIGN KEY (tenant_id, claim_id) REFERENCES fundraising.claim (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, gift_id) REFERENCES fundraising.gift (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX small_line_gift_id ON fundraising.small_line (tenant_id, gift_id);
CREATE INDEX small_line_created_by ON fundraising.small_line (tenant_id, created_by);
SELECT app.enable_tenant_rls('fundraising.small_line');
SELECT app.deny_command('fundraising.small_line', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.small_line
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
-- What is on a claim is fixed once it has been sent, as claim_line is.
CREATE TRIGGER check_claim_line BEFORE INSERT OR DELETE ON fundraising.small_line
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_claim_line();

-- No more is claimed on a gift than it came to, and never both ways.
CREATE FUNCTION fundraising.check_small_line()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.kind = 'gift' THEN
    IF EXISTS (SELECT FROM fundraising.claim_line l
                WHERE l.tenant_id = NEW.tenant_id AND l.gift_id = NEW.gift_id) THEN
      RAISE EXCEPTION 'Gift Aid was claimed on this gift.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'small_line_gift_aided';
    END IF;
    IF NEW.amount_minor + (
         SELECT coalesce(sum(s.amount_minor), 0) FROM fundraising.small_line s
          WHERE s.tenant_id = NEW.tenant_id AND s.gift_id = NEW.gift_id AND s.kind = 'gift')
       > (SELECT g.amount_minor FROM fundraising.gift g
           WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.gift_id) THEN
      RAISE EXCEPTION 'More would be claimed on this gift than it came to.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'small_line_over';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_small_line BEFORE INSERT ON fundraising.small_line
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_small_line();
CREATE FUNCTION fundraising.check_line_not_small()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF EXISTS (SELECT FROM fundraising.small_line s
              WHERE s.tenant_id = NEW.tenant_id AND s.gift_id = NEW.gift_id) THEN
    RAISE EXCEPTION 'This gift was claimed on as a small donation.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'claim_line_small';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_line_not_small BEFORE INSERT ON fundraising.claim_line
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_line_not_small();

-- A gift on a claim as a small donation keeps its day, amount and way of
-- giving, as one on a claim for Gift Aid keeps what HMRC was told. Once a
-- claim is sent, somebody can still learn that a giving site claimed on the
-- gift too. The next claim then gives the tax back.
CREATE OR REPLACE FUNCTION fundraising.check_gift_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  site_claimed boolean := OLD.gift_aid_bar IS NULL AND NEW.gift_aid_bar = 'platform';
BEGIN
  IF site_claimed AND EXISTS (
       SELECT FROM fundraising.claim c
        WHERE c.tenant_id = OLD.tenant_id AND c.status = 'draft'
          AND (EXISTS (SELECT FROM fundraising.claim_line l
                        WHERE l.tenant_id = c.tenant_id AND l.claim_id = c.id AND l.gift_id = OLD.id)
               OR EXISTS (SELECT FROM fundraising.small_line s
                           WHERE s.tenant_id = c.tenant_id AND s.claim_id = c.id AND s.gift_id = OLD.id))) THEN
    site_claimed := false;
  END IF;
  IF OLD.status = 'voided' AND NEW.status <> 'voided' THEN
    RAISE EXCEPTION 'A gift that was taken out stays out.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'gift_is_voided';
  END IF;
  IF OLD.status = 'recorded' AND NEW.status = 'voided' THEN
    NEW.voided_at := pg_catalog.now();
  END IF;
  IF ((NEW.received_on, NEW.amount_minor, NEW.currency, NEW.benefit_minor)
      IS DISTINCT FROM
      (OLD.received_on, OLD.amount_minor, OLD.currency, OLD.benefit_minor)
      OR (NEW.gift_aid_bar IS DISTINCT FROM OLD.gift_aid_bar AND NOT site_claimed))
     AND EXISTS (SELECT FROM fundraising.claim_line l
                  WHERE l.tenant_id = OLD.tenant_id AND l.gift_id = OLD.id) THEN
    RAISE EXCEPTION 'A gift on a Gift Aid claim does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'gift_is_claimed';
  END IF;
  IF ((NEW.received_on, NEW.amount_minor, NEW.currency, NEW.benefit_minor, NEW.method_key)
      IS DISTINCT FROM
      (OLD.received_on, OLD.amount_minor, OLD.currency, OLD.benefit_minor, OLD.method_key)
      OR (NEW.gift_aid_bar IS DISTINCT FROM OLD.gift_aid_bar AND NOT site_claimed))
     AND EXISTS (SELECT FROM fundraising.small_line s
                  WHERE s.tenant_id = OLD.tenant_id AND s.gift_id = OLD.id) THEN
    RAISE EXCEPTION 'A gift on a Gift Aid claim does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'gift_is_claimed';
  END IF;
  RETURN NEW;
END
$function$;

GRANT SELECT, DELETE,
      INSERT (tenant_id, claim_id, gift_id, kind, amount_minor, given_on, created_by)
   ON fundraising.small_line TO app_api;
-- The trigger above reads it when an erasure empties a gift's note, which the worker does.
GRANT SELECT ON fundraising.small_line TO app_worker;
GRANT SELECT (tenant_id, id, claim_id, kind, amount_minor)
   ON fundraising.small_line TO app_warehouse;
