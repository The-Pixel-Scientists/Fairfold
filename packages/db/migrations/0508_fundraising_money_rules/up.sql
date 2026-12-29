-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0508, up: the database refuses what would make the money or a
-- tax claim wrong (ADRs 0103 and 0104). The code writes none of it. These
-- keep a fault in that code from being kept without a word.
--
-- - A payment is a gift of no more than was paid, in the same currency, and
--   money that went back is dealt with only once its gift is taken out.
-- - What is left of a gift is less than the whole of it, which was taken out.
-- - What is in a payout is in its currency, is fixed once it was matched,
--   and never came in with a paying-in as well.
-- - HMRC is asked for tax only on a gift that stands, with the donor's own
--   declaration, and gets back no more than it paid.
--
-- Each is checked as a row is written, on the columns that bear on it, so
-- that a row from before this migration can still have its words emptied.

CREATE FUNCTION fundraising.check_payment_money()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  gift_changed boolean := TG_OP = 'INSERT';
  deposit_changed boolean := TG_OP = 'INSERT';
  gift record;
  deposit record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    gift_changed := NEW.gift_id IS DISTINCT FROM OLD.gift_id;
    deposit_changed := NEW.deposit_id IS DISTINCT FROM OLD.deposit_id;
    IF deposit_changed AND OLD.deposit_id IS NOT NULL AND EXISTS (
         SELECT FROM fundraising.deposit d
          WHERE d.tenant_id = OLD.tenant_id AND d.id = OLD.deposit_id
            AND d.matched_at IS NOT NULL) THEN
      RAISE EXCEPTION 'A payout that was matched keeps what is in it.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_payout_matched';
    END IF;
  END IF;
  IF deposit_changed AND NEW.deposit_id IS NOT NULL THEN
    SELECT d.currency, d.matched_at INTO deposit FROM fundraising.deposit d
      WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.deposit_id;
    IF deposit.matched_at IS NOT NULL THEN
      RAISE EXCEPTION 'A payout that was matched keeps what is in it.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_payout_matched';
    END IF;
    IF deposit.currency <> NEW.currency THEN
      RAISE EXCEPTION 'What is in a payout is in its currency.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_payout_currency';
    END IF;
  END IF;
  IF NEW.gift_id IS NOT NULL AND (gift_changed OR deposit_changed) THEN
    SELECT g.amount_minor, g.currency, g.status, g.deposit_id INTO gift FROM fundraising.gift g
      WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.gift_id;
    IF NEW.kind IN ('payment', 'dispute_won') THEN
      -- It is less than was paid once part of it went back.
      IF gift_changed AND (gift.currency <> NEW.currency OR gift.amount_minor > NEW.amount_minor) THEN
        RAISE EXCEPTION 'A gift is no more than was paid.'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_gift_amount';
      END IF;
      IF NEW.deposit_id IS NOT NULL AND gift.deposit_id IS NOT NULL THEN
        RAISE EXCEPTION 'A gift reaches the bank once.'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'gift_banked_once';
      END IF;
    ELSIF gift_changed AND gift.status <> 'voided' THEN
      RAISE EXCEPTION 'A gift that went back is taken out first.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_gift_stands';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_payment_money BEFORE INSERT OR UPDATE OF gift_id, deposit_id ON fundraising.payment
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_payment_money();

CREATE FUNCTION fundraising.check_payout_matched()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF EXISTS (SELECT FROM fundraising.payment p
              WHERE p.tenant_id = NEW.tenant_id AND p.deposit_id = NEW.id
                AND p.status = 'waiting') THEN
    RAISE EXCEPTION 'A payout is matched once everything in it has been dealt with.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'deposit_waits';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_payout_matched BEFORE UPDATE OF matched_at ON fundraising.deposit
  FOR EACH ROW WHEN (OLD.matched_at IS NULL AND NEW.matched_at IS NOT NULL)
  EXECUTE FUNCTION fundraising.check_payout_matched();

CREATE FUNCTION fundraising.check_gift_money()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  whole record;
  deposit record;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.replaces_id IS NOT NULL THEN
    SELECT g.amount_minor, g.currency, g.status INTO whole FROM fundraising.gift g
      WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.replaces_id;
    IF whole.status <> 'voided' OR whole.currency <> NEW.currency
       OR whole.amount_minor <= NEW.amount_minor THEN
      RAISE EXCEPTION 'What is left of a gift is less than the whole, which was taken out.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'gift_replaces_less';
    END IF;
  END IF;
  IF NEW.deposit_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.deposit_id IS DISTINCT FROM OLD.deposit_id) THEN
    SELECT d.currency, d.kind INTO deposit FROM fundraising.deposit d
      WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.deposit_id;
    IF deposit.kind <> 'paid_in' OR deposit.currency <> NEW.currency THEN
      RAISE EXCEPTION 'Gifts paid in together are in one currency.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'gift_paid_in';
    END IF;
    IF EXISTS (SELECT FROM fundraising.payment p
                WHERE p.tenant_id = NEW.tenant_id AND p.gift_id = NEW.id
                  AND p.kind IN ('payment', 'dispute_won') AND p.deposit_id IS NOT NULL) THEN
      RAISE EXCEPTION 'A gift reaches the bank once.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'gift_banked_once';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_gift_money BEFORE INSERT OR UPDATE OF deposit_id ON fundraising.gift
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_gift_money();

-- HMRC pays Gift Aid in pounds, on a gift that stands and that no giving
-- site has claimed on. A site can turn out to have claimed on a gift that
-- the charity claimed on too, so that tax goes back though the gift stands.
CREATE FUNCTION fundraising.check_claim_money()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  gift record;
BEGIN
  SELECT g.amount_minor, g.currency, g.status, g.voided_at, g.gift_aid_bar, g.donor_party_id
    INTO gift FROM fundraising.gift g WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.gift_id;
  -- One this session cannot see is left to row-level security and the foreign keys.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NEW.kind = 'gift' THEN
    -- One taken out later was claimed on rightly at the time.
    IF gift.voided_at <= NEW.created_at OR gift.gift_aid_bar IS NOT NULL OR gift.currency <> 'GBP'
       OR gift.amount_minor < NEW.donation_minor THEN
      RAISE EXCEPTION 'Gift Aid is claimed on a gift that stands, and on no more than it came to.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'claim_line_gift';
    END IF;
    IF EXISTS (
         SELECT FROM fundraising.payment p
          WHERE p.tenant_id = NEW.tenant_id AND p.gift_id = NEW.gift_id
            AND p.kind IN ('payment', 'dispute_won')
            AND (SELECT sum(a.amount_minor) FROM fundraising.payment a
                  WHERE a.tenant_id = p.tenant_id AND a.platform = p.platform
                    AND a.payment_ref = p.payment_ref AND a.kind = 'gift_aid') > 0) THEN
      RAISE EXCEPTION 'HMRC pays Gift Aid once, and the giving site has claimed it.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'claim_line_site';
    END IF;
    IF gift.donor_party_id IS DISTINCT FROM NEW.donor_party_id OR EXISTS (
         SELECT FROM fundraising.declaration d
          WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.declaration_id
            AND d.donor_party_id <> NEW.donor_party_id) THEN
      RAISE EXCEPTION 'Gift Aid is claimed on the donor''s own declaration.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'claim_line_declared';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
       SELECT FROM fundraising.claim_line l
         JOIN fundraising.claim c ON c.tenant_id = l.tenant_id AND c.id = l.claim_id
        WHERE l.tenant_id = NEW.tenant_id AND l.gift_id = NEW.gift_id AND l.kind = 'gift'
          AND c.status <> 'draft' AND l.donation_minor >= NEW.donation_minor) THEN
    RAISE EXCEPTION 'No more tax goes back than was claimed.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'claim_line_back';
  END IF;
  -- check_gift_change() lets a claimed gift be barred so only once its claim was sent.
  IF gift.status <> 'voided' AND gift.gift_aid_bar IS DISTINCT FROM 'platform' THEN
    RAISE EXCEPTION 'Tax goes back on a gift that was taken out.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'claim_line_stands';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_claim_money BEFORE INSERT ON fundraising.claim_line
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_claim_money();

CREATE FUNCTION fundraising.check_small_back()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.amount_minor > (
       SELECT coalesce(sum(CASE s.kind WHEN 'gift' THEN s.amount_minor ELSE -s.amount_minor END), 0)
         FROM fundraising.small_line s
         JOIN fundraising.claim c ON c.tenant_id = s.tenant_id AND c.id = s.claim_id
        WHERE s.tenant_id = NEW.tenant_id AND s.gift_id = NEW.gift_id
          AND (s.kind = 'adjustment' OR c.status <> 'draft')) THEN
    RAISE EXCEPTION 'No more goes back on a small donation than was claimed.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'small_line_back';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_small_back BEFORE INSERT ON fundraising.small_line
  FOR EACH ROW WHEN (NEW.kind = 'adjustment') EXECUTE FUNCTION fundraising.check_small_back();
