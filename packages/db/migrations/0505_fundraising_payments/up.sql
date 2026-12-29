-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0505, up: money that reaches the charity through a payment
-- service (ADR 0103). The charity's own account with the service takes the
-- money. Fairfold reads what came in and never takes, moves or holds any,
-- and it never sees a card or a bank account (ADR 0041).
--
-- - fundraising.payment_source: a connection to the charity's account with
--   Stripe, PayPal or GoCardless, with its sealed key. An ended one keeps
--   its payments and loses its key.
-- - fundraising.payment: one thing a service or its file says happened to
--   the money: a payment, a fee, a refund, a dispute. A payment waits until
--   somebody says whose gift it is, or that it is not a gift.
-- - fundraising.deposit: money that reached the bank in one go. It is a
--   service's payout, or the cash and cheques paid in together.
--
-- A gift names the deposit it was paid in with, and the gift it stands in
-- place of where part of that one was given back.
--
-- Who paid is emptied once it is not needed: see fundraising.clear_due_payers().
--
-- app_worker reads the services. It records a gift by itself only where the
-- charity has switched that on. No role but the worker can read a key.

CREATE TABLE fundraising.payment_source (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL
    CONSTRAINT payment_source_kind CHECK (kind IN ('stripe', 'paypal', 'gocardless')),
  name text NOT NULL
    CONSTRAINT payment_source_name_length CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT payment_source_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The part of the key that is no secret, such as PayPal's client id.
  account_name text
    CONSTRAINT payment_source_account_name CHECK (account_name ~ '^[A-Za-z0-9._@:-]{1,200}$'),
  sealed_secret bytea
    CONSTRAINT payment_source_sealed CHECK (octet_length(sealed_secret) BETWEEN 29 AND 4096),
  key_version integer
    CONSTRAINT payment_source_key CHECK (key_version BETWEEN 1 AND 1000000),
  -- The service's own place for trying things out, where no money is real.
  practice boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'new'
    CONSTRAINT payment_source_status CHECK (status IN ('new', 'working', 'stopped', 'ended')),
  problem text CONSTRAINT payment_source_problem CHECK (problem ~ '^[a-z][a-z_]{0,39}$'),
  -- Nothing the service took before this day is asked for.
  start_on date NOT NULL
    CONSTRAINT payment_source_start_on CHECK (start_on >= DATE '2000-01-01' AND start_on < DATE '2101-01-01'),
  -- What a gift from it is recorded with unless somebody says otherwise.
  method_key text NOT NULL CONSTRAINT payment_source_method_key CHECK (method_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  campaign_id uuid,
  fund_id uuid,
  -- Whether a payment from a donor who is known for certain is recorded without anyone looking.
  records_known boolean NOT NULL DEFAULT false,
  -- How far the service has been read, and when that last reached the present.
  read_to timestamptz,
  checked_at timestamptz,
  -- When the oldest payment that has not cleared was sent, to look there again.
  pending_since timestamptz,
  -- A demo's: there is no account behind it, so nothing asks a service about it.
  made_up boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  ended_at timestamptz,
  ended_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT payment_source_secret CHECK ((sealed_secret IS NULL) = (key_version IS NULL)),
  -- Money that is only for practice never becomes a gift.
  CONSTRAINT payment_source_practice CHECK (NOT (practice AND records_known)),
  CONSTRAINT payment_source_stopped CHECK ((status = 'stopped') = (problem IS NOT NULL)),
  CONSTRAINT payment_source_ended CHECK (
    (status = 'ended') = (ended_at IS NOT NULL) AND (ended_at IS NULL) = (ended_by IS NULL)
    AND (status = 'ended') = (sealed_secret IS NULL)),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES fundraising.campaign (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, ended_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX payment_source_name_once ON fundraising.payment_source (tenant_id, lower(name))
  WHERE status <> 'ended';
CREATE INDEX payment_source_campaign_id ON fundraising.payment_source (tenant_id, campaign_id)
  WHERE campaign_id IS NOT NULL;
CREATE INDEX payment_source_created_by ON fundraising.payment_source (tenant_id, created_by);
CREATE INDEX payment_source_updated_by ON fundraising.payment_source (tenant_id, updated_by);
CREATE INDEX payment_source_ended_by ON fundraising.payment_source (tenant_id, ended_by)
  WHERE ended_by IS NOT NULL;
SELECT app.enable_tenant_rls('fundraising.payment_source');
SELECT app.deny_command('fundraising.payment_source', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.payment_source
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON fundraising.payment_source
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- An ended connection never changes. Its service is fixed by the grants.
CREATE FUNCTION fundraising.check_payment_source_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status = 'ended' THEN
    RAISE EXCEPTION 'An ended connection does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_source_ended_fixed';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_payment_source_change BEFORE UPDATE ON fundraising.payment_source
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_payment_source_change();
GRANT SELECT (tenant_id, id, kind, name, account_name, key_version, practice, made_up, status, problem,
              start_on, method_key, campaign_id, fund_id, records_known, read_to, checked_at,
              created_at, created_by, updated_at, updated_by, ended_at, ended_by),
      INSERT (tenant_id, id, kind, name, account_name, sealed_secret, key_version, practice,
              start_on, method_key, campaign_id, fund_id, records_known, created_by, updated_by),
      UPDATE (name, account_name, sealed_secret, key_version, practice, status, problem,
              method_key, campaign_id, fund_id, records_known, updated_by, ended_at, ended_by)
   ON fundraising.payment_source TO app_api;
GRANT SELECT, UPDATE (status, problem, read_to, checked_at, pending_since)
   ON fundraising.payment_source TO app_worker;

-- Money that reached the bank in one go, which is one line on the bank
-- statement. A service's payout can be money out, when refunds came to more
-- than gifts did.
CREATE TABLE fundraising.deposit (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CONSTRAINT deposit_kind CHECK (kind IN ('payout', 'paid_in')),
  platform text CONSTRAINT deposit_platform CHECK (platform IN ('stripe', 'paypal', 'gocardless', 'justgiving', 'enthuse')),
  source_id uuid,
  -- What the service calls it.
  external_id text CONSTRAINT deposit_external_id CHECK (external_id ~ '^[A-Za-z0-9][A-Za-z0-9 ._:/#-]{0,99}$'),
  -- When the service sent it, for one that never says what it put in.
  made_at timestamptz,
  arrived_on date NOT NULL
    CONSTRAINT deposit_arrived_on CHECK (arrived_on >= DATE '1900-01-01' AND arrived_on < DATE '2101-01-01'),
  amount_minor bigint NOT NULL
    CONSTRAINT deposit_amount_minor CHECK (amount_minor BETWEEN -100000000000 AND 100000000000),
  -- What was taken off before gifts recorded by hand arrived together.
  fee_minor bigint NOT NULL DEFAULT 0
    CONSTRAINT deposit_fee_minor CHECK (fee_minor BETWEEN 0 AND 100000000000),
  currency text NOT NULL CONSTRAINT deposit_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- What the bank statement says, or the number on the paying-in slip.
  reference text NOT NULL DEFAULT ''
    CONSTRAINT deposit_reference_length CHECK (char_length(reference) BETWEEN 0 AND 100)
    CONSTRAINT deposit_reference_text CHECK (reference !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL
    CONSTRAINT deposit_status CHECK (status IN ('coming', 'arrived', 'failed')),
  -- When the service last said what is in it.
  listed_at timestamptz,
  -- When every payment in it had been dealt with. What is in it is then fixed.
  matched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT deposit_once UNIQUE (tenant_id, platform, external_id),
  CONSTRAINT deposit_payout CHECK (
    (kind = 'payout') = (platform IS NOT NULL) AND (platform IS NULL) = (external_id IS NULL)
    AND (kind = 'payout' OR source_id IS NULL) AND (kind = 'paid_in' OR fee_minor = 0)),
  CONSTRAINT deposit_paid_in CHECK (
    kind = 'payout' OR (amount_minor > 0 AND status = 'arrived' AND created_by IS NOT NULL)),
  CONSTRAINT deposit_matched CHECK (matched_at IS NULL OR status = 'arrived'),
  FOREIGN KEY (tenant_id, source_id) REFERENCES fundraising.payment_source (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX deposit_recent ON fundraising.deposit (tenant_id, arrived_on DESC, id);
CREATE INDEX deposit_open ON fundraising.deposit (tenant_id, source_id) WHERE matched_at IS NULL;
CREATE INDEX deposit_source_id ON fundraising.deposit (tenant_id, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX deposit_created_by ON fundraising.deposit (tenant_id, created_by) WHERE created_by IS NOT NULL;
SELECT app.enable_tenant_rls('fundraising.deposit');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.deposit
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- A payout is the service's own record. Only a paying-in made up by mistake goes.
-- What was matched is fixed, unless the bank sends the money back to the service,
-- or a later file from a giving site has more of the same payout in it.
CREATE FUNCTION fundraising.check_deposit_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.kind = 'payout' THEN
      RAISE EXCEPTION 'A payout stays.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'deposit_kept';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.matched_at IS NOT NULL
     AND (NEW.arrived_on, NEW.amount_minor, NEW.currency, NEW.matched_at)
         IS DISTINCT FROM (OLD.arrived_on, OLD.amount_minor, OLD.currency, OLD.matched_at)
     AND NOT (OLD.kind = 'payout' AND NEW.status = 'failed' AND NEW.matched_at IS NULL
              AND (NEW.amount_minor, NEW.currency) = (OLD.amount_minor, OLD.currency))
     AND NOT (OLD.kind = 'payout' AND OLD.source_id IS NULL AND NEW.matched_at IS NULL
              AND (NEW.arrived_on, NEW.amount_minor, NEW.currency)
                  = (OLD.arrived_on, OLD.amount_minor, OLD.currency)) THEN
    RAISE EXCEPTION 'A payout that was matched keeps what is in it.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'deposit_is_matched';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_deposit_change BEFORE UPDATE OR DELETE ON fundraising.deposit
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_deposit_change();
GRANT SELECT, DELETE,
      INSERT (tenant_id, kind, platform, external_id, arrived_on, amount_minor, fee_minor, currency,
              reference, status, listed_at, matched_at, created_by),
      UPDATE (matched_at, amount_minor, arrived_on)
   ON fundraising.deposit TO app_api;
GRANT SELECT,
      INSERT (tenant_id, kind, platform, source_id, external_id, made_at, arrived_on, amount_minor,
              currency, reference, status, listed_at),
      UPDATE (arrived_on, amount_minor, reference, status, listed_at, matched_at)
   ON fundraising.deposit TO app_worker;

-- A giving site's file says what came in through the site. Its rows wait to be
-- checked as a service's payments do, and are recorded the way it says.
ALTER TABLE fundraising.gift_import
  ADD COLUMN platform text CONSTRAINT gift_import_platform CHECK (platform IN ('paypal', 'justgiving', 'enthuse')),
  ADD COLUMN method_key text CONSTRAINT gift_import_method_key CHECK (method_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  ADD COLUMN campaign_id uuid,
  ADD COLUMN fund_id uuid,
  -- Whether the site claims Gift Aid itself, so that nobody claims it twice.
  ADD COLUMN claims_gift_aid boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT gift_import_payments CHECK (
    (platform IS NULL) = (method_key IS NULL)
    AND (platform IS NOT NULL OR (campaign_id IS NULL AND fund_id IS NULL AND NOT claims_gift_aid))),
  ADD FOREIGN KEY (tenant_id, campaign_id) REFERENCES fundraising.campaign (tenant_id, id)
    ON DELETE RESTRICT;
CREATE INDEX gift_import_campaign_id ON fundraising.gift_import (tenant_id, campaign_id)
  WHERE campaign_id IS NOT NULL;
GRANT INSERT (platform, method_key, campaign_id, fund_id, claims_gift_aid)
   ON fundraising.gift_import TO app_api;

-- A gift paid in with others names the deposit. One that stands in place of
-- another, part of which was given back, names that one. The day money was
-- given back is not always the day somebody says so.
ALTER TABLE fundraising.gift
  ADD COLUMN deposit_id uuid,
  ADD COLUMN replaces_id uuid,
  ADD COLUMN given_back_on date
    CONSTRAINT gift_given_back_on CHECK (given_back_on >= DATE '1900-01-01' AND given_back_on < DATE '2101-01-01'),
  DROP CONSTRAINT gift_gift_aid_bar,
  ADD CONSTRAINT gift_gift_aid_bar CHECK (
    gift_aid_bar IN ('payment', 'raffle', 'company', 'behalf', 'voucher', 'conditions', 'declined',
                     'platform')),
  DROP CONSTRAINT gift_void_reason,
  ADD CONSTRAINT gift_void_reason CHECK (
    void_reason IN ('mistake', 'refunded', 'bounced', 'disputed')),
  ADD CONSTRAINT gift_given_back CHECK (
    given_back_on IS NULL OR (status = 'voided' AND void_reason <> 'mistake')),
  ADD CONSTRAINT gift_replaces CHECK (replaces_id <> id),
  ADD FOREIGN KEY (tenant_id, deposit_id) REFERENCES fundraising.deposit (tenant_id, id)
    ON DELETE RESTRICT,
  ADD FOREIGN KEY (tenant_id, replaces_id) REFERENCES fundraising.gift (tenant_id, id)
    ON DELETE RESTRICT;
CREATE INDEX gift_deposit_id ON fundraising.gift (tenant_id, deposit_id) WHERE deposit_id IS NOT NULL;
CREATE UNIQUE INDEX gift_replaces_once ON fundraising.gift (tenant_id, replaces_id)
  WHERE replaces_id IS NOT NULL;
GRANT INSERT (replaces_id), UPDATE (deposit_id, given_back_on) ON fundraising.gift TO app_api;
GRANT INSERT (tenant_id, donor_party_id, received_on, amount_minor, currency, method_key,
              reference, campaign_id, fund_id, promise_id, note, created_by, updated_by)
   ON fundraising.gift TO app_worker;
GRANT SELECT ON fundraising.settings, fundraising.campaign TO app_worker;
-- A payment in a currency the organisation does not use waits for somebody.
GRANT SELECT (award_currencies) ON app.tenant TO app_worker;

-- What a service, or the file somebody took in from one, says happened to
-- the money. The amount is before the fee, and money out is below zero.
CREATE TABLE fundraising.payment (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CONSTRAINT payment_platform CHECK (platform IN ('stripe', 'paypal', 'gocardless', 'justgiving', 'enthuse')),
  source_id uuid,
  import_id uuid,
  kind text NOT NULL
    CONSTRAINT payment_kind CHECK (
      kind IN ('payment', 'refund', 'dispute', 'dispute_won', 'failure', 'fee', 'gift_aid', 'other')),
  -- What the service calls this entry, and the payment it is about.
  external_id text NOT NULL CONSTRAINT payment_external_id CHECK (external_id ~ '^[A-Za-z0-9][A-Za-z0-9 ._:/#-]{0,199}$'),
  payment_ref text CONSTRAINT payment_payment_ref CHECK (payment_ref ~ '^[A-Za-z0-9][A-Za-z0-9 ._:/#-]{0,99}$'),
  -- What the service calls whoever paid, or the mandate they pay under.
  payer_ref text CONSTRAINT payment_payer_ref CHECK (payer_ref ~ '^[A-Za-z0-9][A-Za-z0-9 ._:/#-]{0,99}$'),
  taken_at timestamptz,
  taken_on date NOT NULL
    CONSTRAINT payment_taken_on CHECK (taken_on >= DATE '1900-01-01' AND taken_on < DATE '2101-01-01'),
  amount_minor bigint NOT NULL
    CONSTRAINT payment_amount_minor CHECK (
      amount_minor BETWEEN -100000000000 AND 100000000000 AND amount_minor <> 0),
  fee_minor bigint NOT NULL DEFAULT 0
    CONSTRAINT payment_fee_minor CHECK (fee_minor BETWEEN -100000000000 AND 100000000000),
  currency text NOT NULL CONSTRAINT payment_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- Who paid and what they said, until somebody has dealt with it.
  payer_name text NOT NULL DEFAULT ''
    CONSTRAINT payment_payer_name_length CHECK (char_length(payer_name) BETWEEN 0 AND 200)
    CONSTRAINT payment_payer_name_text CHECK (payer_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  payer_email text NOT NULL DEFAULT ''
    CONSTRAINT payment_payer_email_length CHECK (char_length(payer_email) BETWEEN 0 AND 254)
    CONSTRAINT payment_payer_email_text CHECK (payer_email !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  detail text NOT NULL DEFAULT ''
    CONSTRAINT payment_detail_length CHECK (char_length(detail) BETWEEN 0 AND 300)
    CONSTRAINT payment_detail_text CHECK (detail !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- 'none' where there is nothing for anybody to say, as with a fee.
  status text NOT NULL
    CONSTRAINT payment_status CHECK (status IN ('waiting', 'recorded', 'left_out', 'none')),
  gift_id uuid,
  deposit_id uuid,
  decided_at timestamptz,
  -- Nobody, where it was recorded without anyone looking.
  decided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT payment_once UNIQUE (tenant_id, platform, external_id),
  CONSTRAINT payment_one_origin CHECK (num_nonnulls(source_id, import_id) = 1),
  CONSTRAINT payment_kind_status CHECK (
    (kind IN ('fee', 'gift_aid', 'other')) = (status = 'none')),
  CONSTRAINT payment_kind_amount CHECK (
    CASE WHEN kind IN ('payment', 'dispute_won') THEN amount_minor > 0
         -- A site takes it back with a donation it refunded.
         WHEN kind = 'gift_aid' THEN amount_minor <> 0
         WHEN kind IN ('refund', 'dispute', 'failure') THEN amount_minor < 0
         ELSE true END),
  CONSTRAINT payment_recorded CHECK ((status = 'recorded') = (gift_id IS NOT NULL)),
  CONSTRAINT payment_decided CHECK (
    (status IN ('waiting', 'none')) = (decided_at IS NULL) AND (decided_by IS NULL OR decided_at IS NOT NULL)),
  CONSTRAINT payment_payer_gone CHECK (
    status <> 'recorded' OR (payer_name = '' AND payer_email = '' AND detail = '')),
  FOREIGN KEY (tenant_id, source_id) REFERENCES fundraising.payment_source (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, import_id) REFERENCES fundraising.gift_import (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, gift_id) REFERENCES fundraising.gift (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, deposit_id) REFERENCES fundraising.deposit (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX payment_recent ON fundraising.payment (tenant_id, taken_on DESC, id);
CREATE INDEX payment_waiting ON fundraising.payment (tenant_id, taken_on DESC, id)
  WHERE status = 'waiting';
CREATE INDEX payment_ref ON fundraising.payment (tenant_id, platform, payment_ref)
  WHERE payment_ref IS NOT NULL;
CREATE INDEX payment_payer ON fundraising.payment (tenant_id, platform, payer_ref, taken_on DESC)
  WHERE payer_ref IS NOT NULL;
CREATE INDEX payment_unpaid ON fundraising.payment (tenant_id, source_id, taken_at)
  WHERE deposit_id IS NULL;
CREATE INDEX payment_source_id ON fundraising.payment (tenant_id, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX payment_import_id ON fundraising.payment (tenant_id, import_id) WHERE import_id IS NOT NULL;
CREATE INDEX payment_gift_id ON fundraising.payment (tenant_id, gift_id) WHERE gift_id IS NOT NULL;
CREATE INDEX payment_deposit_id ON fundraising.payment (tenant_id, deposit_id) WHERE deposit_id IS NOT NULL;
CREATE INDEX payment_decided_by ON fundraising.payment (tenant_id, decided_by) WHERE decided_by IS NOT NULL;
-- One payment is one gift: two payments never share one.
CREATE UNIQUE INDEX payment_gift_once ON fundraising.payment (tenant_id, gift_id)
  WHERE gift_id IS NOT NULL AND kind IN ('payment', 'dispute_won');
SELECT app.enable_tenant_rls('fundraising.payment');
SELECT app.deny_command('fundraising.payment', 'DELETE');
-- Erased is final (ADR 0027): nothing is written of who paid once the donor of
-- the gift it became is erased. The entry itself stays, and so does the gift.
CREATE FUNCTION fundraising.refuse_erased_payer()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.payer_ref IS NOT NULL OR NEW.payer_name <> '' OR NEW.payer_email <> ''
          OR NEW.detail <> '')
     AND EXISTS (SELECT FROM fundraising.gift g
                  WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.gift_id
                    AND party.is_erased(g.tenant_id, g.donor_party_id)) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER refuse_erased_payer
  BEFORE INSERT OR UPDATE OF gift_id, external_id, payment_ref, payer_ref, payer_name, payer_email,
                             detail
  ON fundraising.payment
  FOR EACH ROW WHEN (NEW.gift_id IS NOT NULL) EXECUTE FUNCTION fundraising.refuse_erased_payer();
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.payment
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT,
      INSERT (tenant_id, platform, import_id, kind, external_id, payment_ref, taken_on,
              amount_minor, fee_minor, currency, payer_name, payer_email, detail, status,
              deposit_id),
      UPDATE (status, gift_id, deposit_id, fee_minor, payer_name, payer_email, payer_ref, detail,
              decided_at, decided_by)
   ON fundraising.payment TO app_api;
GRANT SELECT,
      INSERT (tenant_id, platform, source_id, kind, external_id, payment_ref, payer_ref,
              taken_at, taken_on, amount_minor, fee_minor, currency, payer_name, payer_email,
              detail, status, deposit_id, decided_at),
      UPDATE (status, gift_id, deposit_id, payer_name, payer_email, payer_ref, detail, decided_at)
   ON fundraising.payment TO app_worker;

-- Who paid is kept while somebody may still need it to say whose gift it was:
-- for 90 days after they said it was not one, and for a year at the longest
-- (ADR 0103). The nightly sweep then empties it through
-- app.apply_retention('payment_payers'), whose owner alone may call
-- fundraising.clear_due_payers(). The entry itself stays, and names nobody. A
-- payment that became a gift says nothing of who paid but the service's own name
-- for them, which goes when the donor is erased.
GRANT SELECT (tenant_id, id, status, gift_id, decided_at, created_at, payer_name, payer_email,
              payer_ref, detail),
      UPDATE (payer_name, payer_email, payer_ref, detail)
   ON fundraising.payment TO owner_app_apply_retention;
CREATE POLICY retention_empty ON fundraising.payment AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (gift_id IS NULL
         AND (created_at < now() - interval '365 days'
              OR (status = 'left_out' AND decided_at < now() - interval '90 days')));

CREATE FUNCTION fundraising.clear_due_payers(at_most integer)
  RETURNS TABLE (target text, deleted integer, anonymised integer)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  clear_tenant CONSTANT uuid := app.current_tenant_id();
BEGIN
  target := 'fundraising.payment';
  UPDATE fundraising.payment AS p
     SET payer_name = '', payer_email = '', payer_ref = NULL, detail = ''
   WHERE p.tenant_id = clear_tenant
     AND p.id = ANY (ARRAY(
           SELECT d.id FROM fundraising.payment AS d
            WHERE d.tenant_id = clear_tenant AND d.gift_id IS NULL
              AND (d.payer_name <> '' OR d.payer_email <> '' OR d.payer_ref IS NOT NULL
                   OR d.detail <> '')
              AND (d.created_at < pg_catalog.now() - interval '365 days'
                   OR (d.status = 'left_out'
                       AND d.decided_at < pg_catalog.now() - interval '90 days'))
            ORDER BY d.id
            LIMIT clear_due_payers.at_most));
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;
END
$function$;
REVOKE ALL ON FUNCTION fundraising.clear_due_payers(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fundraising.clear_due_payers(integer) TO owner_app_apply_retention;

-- Replaced as its owner, so it keeps its owner and grants (ADR 0023). The
-- earlier policies are as migration 0495 wrote them.
GRANT CREATE ON SCHEMA app TO owner_app_apply_retention;
SET LOCAL ROLE owner_app_apply_retention;

CREATE OR REPLACE FUNCTION app.apply_retention(policy text)
  RETURNS TABLE (target text, deleted integer, anonymised integer)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  retention_tenant CONSTANT uuid := app.current_tenant_id();
  batch_size CONSTANT integer := 1000;
  minimum_days integer;
  setting_days integer;
  cut_off timestamptz;
  removed integer;
  emptied integer := 0;
  due uuid[];
BEGIN
  IF retention_tenant IS NULL THEN
    RAISE EXCEPTION 'Retention applies only with a tenant set.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF policy = 'audit' THEN
    RAISE EXCEPTION 'The audit policy is applied by app.purge_expired_audit().'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Volunteers, Membership, Payments, Due Diligence and Fundraising each work out
  -- what is due and clear it, as this function's owner. The conditions keep the others from
  -- running at all.
  IF policy IN ('volunteer_records', 'member_writing', 'bank_details',
                'due_diligence_records', 'payment_payers') THEN
    FOR target, deleted, anonymised IN
      SELECT c.target, c.deleted, c.anonymised FROM volunteers.clear_due_records(200) AS c
       WHERE policy = 'volunteer_records'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM membership.clear_due_writing(200) AS c
       WHERE policy = 'member_writing'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM finance.clear_due_details(200) AS c
       WHERE policy = 'bank_details'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM assure.clear_due_records(1000) AS c
       WHERE policy = 'due_diligence_records'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM fundraising.clear_due_payers(1000) AS c
       WHERE policy = 'payment_payers'
    LOOP
      IF deleted + anonymised > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target)
                  || CASE WHEN anonymised > 0
                          THEN pg_catalog.jsonb_build_object('anonymised', anonymised)
                          ELSE pg_catalog.jsonb_build_object('deleted', deleted) END);
      END IF;
      RETURN NEXT;
    END LOOP;
    RETURN;
  END IF;

  IF policy = 'forms_responses' THEN
    cut_off := pg_catalog.now() - interval '1 day';
    target := 'forms.respondent_token';
    DELETE FROM forms.respondent_token
     WHERE id = ANY (ARRAY(SELECT t.id FROM forms.respondent_token t
                            WHERE t.tenant_id = retention_tenant AND t.expires_at < cut_off
                            LIMIT batch_size));
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed > 0 THEN
      INSERT INTO app.audit_event
        (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
      VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
              'platform.retention.applied', 'platform.retention', retention_tenant,
              pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
    END IF;
    deleted := removed;
    anonymised := 0;
    RETURN NEXT;

    target := 'forms.response_note';
    DELETE FROM forms.response_note
     WHERE id = ANY (ARRAY(SELECT n.id FROM forms.response_note n
                            WHERE n.tenant_id = retention_tenant AND n.retain_until < cut_off
                              AND NOT EXISTS (SELECT FROM forms.response r
                                                JOIN privacy.legal_hold h
                                                  ON h.tenant_id = r.tenant_id
                                                 AND h.person_id = r.respondent_person_id
                                                 AND h.lifted_at IS NULL
                                               WHERE r.tenant_id = n.tenant_id
                                                 AND r.id = n.response_id)
                            LIMIT batch_size));
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed > 0 THEN
      INSERT INTO app.audit_event
        (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
      VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
              'platform.retention.applied', 'platform.retention', retention_tenant,
              pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
    END IF;
    deleted := removed;
    RETURN NEXT;

    target := 'forms.response';
    DELETE FROM forms.response
     WHERE id = ANY (ARRAY(SELECT r.id FROM forms.response r
                            WHERE r.tenant_id = retention_tenant AND r.retain_until < cut_off
                              AND NOT EXISTS (SELECT FROM forms.respondent_token t
                                               WHERE t.tenant_id = r.tenant_id
                                                 AND t.response_id = r.id)
                              AND NOT EXISTS (SELECT FROM forms.response_note n
                                               WHERE n.tenant_id = r.tenant_id
                                                 AND n.response_id = r.id)
                              AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                               WHERE h.tenant_id = r.tenant_id
                                                 AND h.person_id = r.respondent_person_id
                                                 AND h.lifted_at IS NULL)
                            LIMIT batch_size));
  ELSIF policy = 'privacy_rights_request' OR policy = 'privacy_breach' THEN
    -- A year at least; six years unless the tenant has set its own period.
    SELECT p.days INTO setting_days
      FROM app.retention_policy p
     WHERE p.tenant_id = retention_tenant AND p.policy = apply_retention.policy;
    cut_off := pg_catalog.now()
      - pg_catalog.make_interval(days => GREATEST(365, COALESCE(setting_days, 2190)));

    IF policy = 'privacy_rights_request' THEN
      -- A copy handed to somebody goes long before the request does.
      target := 'privacy.request_file';
      DELETE FROM privacy.request_file
       WHERE id = ANY (ARRAY(SELECT f.id FROM privacy.request_file f
                               JOIN privacy.rights_request r
                                 ON r.tenant_id = f.tenant_id AND r.id = f.request_id
                              WHERE f.tenant_id = retention_tenant
                                AND f.created_at < pg_catalog.now() - interval '90 days'
                                AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                                 WHERE h.tenant_id = r.tenant_id
                                                   AND h.person_id = r.subject_person_id
                                                   AND h.lifted_at IS NULL)
                              LIMIT batch_size));
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      -- The requests to delete, with everything that hangs on them.
      due := ARRAY(SELECT r.id FROM privacy.rights_request r
                    WHERE r.tenant_id = retention_tenant AND r.clock_state = 'closed'
                      AND EXISTS (SELECT FROM privacy.request_clock_event e
                                   WHERE e.tenant_id = r.tenant_id AND e.request_id = r.id
                                     AND e.kind = 'closed' AND e.created_at < cut_off)
                      AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                       WHERE h.tenant_id = r.tenant_id
                                         AND h.person_id = r.subject_person_id
                                         AND h.lifted_at IS NULL)
                      AND NOT EXISTS (SELECT FROM privacy.request_file f
                                       WHERE f.tenant_id = r.tenant_id AND f.request_id = r.id)
                    LIMIT batch_size);
      target := 'privacy.request_message';
      DELETE FROM privacy.request_message
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.request_reminder';
      DELETE FROM privacy.request_reminder
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.request_task';
      DELETE FROM privacy.request_task
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.request_clock_event';
      DELETE FROM privacy.request_clock_event
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.rights_request';
      DELETE FROM privacy.rights_request
       WHERE tenant_id = retention_tenant AND id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.legal_hold';
      DELETE FROM privacy.legal_hold
       WHERE id = ANY (ARRAY(SELECT h.id FROM privacy.legal_hold h
                              WHERE h.tenant_id = retention_tenant AND h.lifted_at < cut_off
                              LIMIT batch_size));
    ELSE
      -- A breach nobody has changed or assessed since, with its assessments. Any
      -- email about a deadline is no record worth keeping longer than that.
      due := ARRAY(SELECT b.id FROM privacy.breach b
                    WHERE b.tenant_id = retention_tenant AND b.updated_at < cut_off
                      AND NOT EXISTS (SELECT FROM privacy.breach_assessment a
                                       WHERE a.tenant_id = b.tenant_id AND a.breach_id = b.id
                                         AND a.created_at >= cut_off)
                    LIMIT batch_size);
      target := 'privacy.deadline_reminder';
      DELETE FROM privacy.deadline_reminder
       WHERE tenant_id = retention_tenant
         AND (breach_id = ANY (due)
              OR id = ANY (ARRAY(SELECT m.id FROM privacy.deadline_reminder m
                                  WHERE m.tenant_id = retention_tenant AND m.updated_at < cut_off
                                  LIMIT batch_size)));
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.breach_assessment';
      DELETE FROM privacy.breach_assessment
       WHERE tenant_id = retention_tenant AND breach_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.breach';
      DELETE FROM privacy.breach
       WHERE tenant_id = retention_tenant AND id = ANY (due);
    END IF;
  ELSIF policy = 'gift_aid_records' THEN
    -- Emptied and not deleted: the claim keeps its amounts, which name nobody.
    cut_off := pg_catalog.now() - interval '1 day';
    target := 'fundraising.claim_line';
    UPDATE fundraising.claim_line
       SET title = NULL, first_name = NULL, last_name = NULL, house = NULL, postcode = NULL,
           emptied_at = pg_catalog.now()
     WHERE id = ANY (ARRAY(SELECT l.id FROM fundraising.claim_line l
                            WHERE l.tenant_id = retention_tenant AND l.emptied_at IS NULL
                              AND l.keep_until < cut_off
                              AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                               WHERE h.tenant_id = l.tenant_id
                                                 AND h.person_id = l.donor_party_id
                                                 AND h.lifted_at IS NULL)
                            LIMIT batch_size));
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed > 0 THEN
      INSERT INTO app.audit_event
        (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
      VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
              'platform.retention.applied', 'platform.retention', retention_tenant,
              pg_catalog.jsonb_build_object('policy', policy, 'target', target,
                                            'anonymised', removed));
    END IF;
    deleted := 0;
    anonymised := removed;
    RETURN NEXT;

    -- One that still covers what its donor gives next stays while they are on record.
    target := 'fundraising.declaration';
    UPDATE fundraising.declaration
       SET title = NULL, first_name = NULL, last_name = NULL, house = NULL, address = NULL,
           postcode = NULL, emptied_at = pg_catalog.now()
     WHERE id = ANY (ARRAY(SELECT d.id FROM fundraising.declaration d
                             JOIN party.party p
                               ON p.tenant_id = d.tenant_id AND p.id = d.donor_party_id
                            WHERE d.tenant_id = retention_tenant AND d.emptied_at IS NULL
                              AND d.keep_until < cut_off
                              AND (d.gift_id IS NOT NULL OR d.ended_on IS NOT NULL
                                   OR p.status = 'erased')
                              AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                               WHERE h.tenant_id = d.tenant_id
                                                 AND h.person_id = d.donor_party_id
                                                 AND h.lifted_at IS NULL)
                            LIMIT batch_size));
    GET DIAGNOSTICS emptied = ROW_COUNT;
  ELSE
    minimum_days := CASE policy WHEN 'crm_import_rows' THEN 30 WHEN 'crm_import_jobs' THEN 90 END;
    IF minimum_days IS NULL THEN
      RAISE EXCEPTION 'No retention targets exist for this policy.'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT p.days INTO setting_days
      FROM app.retention_policy p
     WHERE p.tenant_id = retention_tenant AND p.policy = apply_retention.policy;
    cut_off := pg_catalog.now()
      - pg_catalog.make_interval(days => GREATEST(minimum_days, COALESCE(setting_days, 0)));

    IF policy = 'crm_import_rows' THEN
      target := 'crm.import_row';
      DELETE FROM crm.import_row
       WHERE id = ANY (ARRAY(SELECT r.id FROM crm.import_row r
                               JOIN crm.import_job j ON j.tenant_id = r.tenant_id AND j.id = r.job_id
                              WHERE r.tenant_id = retention_tenant AND j.updated_at < cut_off
                              LIMIT batch_size));
    ELSE
      target := 'crm.import_job';
      DELETE FROM crm.import_job
       WHERE id = ANY (ARRAY(SELECT j.id FROM crm.import_job j
                              WHERE j.tenant_id = retention_tenant AND j.updated_at < cut_off
                                AND NOT EXISTS (SELECT FROM crm.import_row r
                                                 WHERE r.tenant_id = j.tenant_id AND r.job_id = j.id)
                              LIMIT batch_size));
    END IF;
  END IF;
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF policy = 'gift_aid_records' THEN
    -- Its rows were emptied, and stay.
    removed := 0;
  END IF;

  IF removed > 0 OR emptied > 0 THEN
    INSERT INTO app.audit_event
      (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
    VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system', 'platform.retention.applied',
            'platform.retention', retention_tenant,
            pg_catalog.jsonb_build_object('policy', policy, 'target', target)
              || CASE WHEN emptied > 0 THEN pg_catalog.jsonb_build_object('anonymised', emptied)
                      ELSE pg_catalog.jsonb_build_object('deleted', removed) END);
  END IF;
  deleted := removed;
  anonymised := emptied;
  RETURN NEXT;
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_apply_retention;

SELECT pgboss.create_queue('platform.fundraising_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.fundraising_fan_out',
  '{"policy": "standard", "deadLetter": "platform.fundraising_fan_out.dead"}');
SELECT pgboss.create_queue('fundraising.payment_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('fundraising.payment_scan',
  '{"policy": "standard", "deadLetter": "fundraising.payment_scan.dead"}');
SELECT pgboss.create_queue('fundraising.payment_read.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('fundraising.payment_read',
  '{"policy": "standard", "deadLetter": "fundraising.payment_read.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.fundraising_fan_out.dead', 'platform'),
         ('platform.fundraising_fan_out', 'platform'),
         ('fundraising.payment_scan.dead', 'tenant'), ('fundraising.payment_scan', 'tenant'),
         ('fundraising.payment_read.dead', 'tenant'), ('fundraising.payment_read', 'tenant');
