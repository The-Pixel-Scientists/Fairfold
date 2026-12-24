-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0446, up: the fundraising schema (ADR 0016, ADR 0075, issue
-- 399): what supporters give and promise, and the Gift Aid claimed on it.
-- Lists and caps copy the contracts in modules/fundraising/src/contracts;
-- test/fundraising/contracts.test.ts reads them back.
--
-- - fundraising.settings: the organisation's own words, letters, Gift Aid
--   details and reminders.
-- - fundraising.campaign: an appeal, and the campaign it is part of.
-- - fundraising.ask, with fundraising.ask_task: money asked for and not yet
--   won or lost.
-- - fundraising.promise and fundraising.promise_date: a regular gift, or a
--   pledge with the days it is due.
-- - fundraising.legacy: a gift in a will, from the first word of it to the
--   last payment.
-- - fundraising.gift and fundraising.gift_import: money that came in.
-- - fundraising.declaration: a donor's Gift Aid declaration, with the name
--   and home address they gave and the words they agreed to.
-- - fundraising.claim and fundraising.claim_line: what is claimed from HMRC,
--   as it was claimed.
-- - fundraising.letter and fundraising.letter_gift: a thank-you and the
--   gifts it is for.
--
-- Supporters are parties of the shared record: there is no list of them
-- here. Nothing here is a ledger (ADR 0041): no total is stored, and a fund
-- or an Impact framework is named by its id with no foreign key (ADR 0016).
-- An amount is positive whole minor units.
--
-- A declaration that Gift Aid was claimed on, and the claim's own lines,
-- outlive an erasure until keep_until (ADR 0070, ADR 0075). The nightly
-- sweep (migration 0447) then empties them.
--
-- Every table is a tenant table under app.enable_tenant_rls(), with column
-- grants. Times come from the database. The migration writes no audit
-- event: the server writes them with the actor from the session (rule 4).

CREATE SCHEMA fundraising AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA fundraising FROM PUBLIC;
GRANT USAGE ON SCHEMA fundraising TO app_api, app_worker, app_warehouse;

-- One row for each tenant that has changed what ships. The API checks each
-- entry and keeps every key once saved; the database checks the shape only.
CREATE TABLE fundraising.settings (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  words jsonb NOT NULL
    CONSTRAINT settings_words CHECK (
      jsonb_typeof(words) = 'object' AND octet_length(words::text) <= 131072),
  letters jsonb NOT NULL
    CONSTRAINT settings_letters CHECK (
      jsonb_typeof(letters) = 'array' AND jsonb_array_length(letters) BETWEEN 1 AND 20
      AND octet_length(letters::text) <= 262144),
  gift_aid jsonb NOT NULL
    CONSTRAINT settings_gift_aid CHECK (
      jsonb_typeof(gift_aid) = 'object' AND octet_length(gift_aid::text) <= 16384),
  -- Which of the shared consent purposes cover asking for money (ADR 0033).
  contact_purposes text[] NOT NULL DEFAULT ARRAY[]::text[]
    CONSTRAINT settings_contact_purposes CHECK (
      cardinality(contact_purposes) <= 30 AND array_position(contact_purposes, NULL) IS NULL),
  thank_days integer NOT NULL CONSTRAINT settings_thank_days CHECK (thank_days BETWEEN 1 AND 365),
  warn_days integer NOT NULL CONSTRAINT settings_warn_days CHECK (warn_days BETWEEN 1 AND 365),
  late_days integer NOT NULL CONSTRAINT settings_late_days CHECK (late_days BETWEEN 0 AND 90),
  lapse_months integer NOT NULL
    CONSTRAINT settings_lapse_months CHECK (lapse_months BETWEEN 1 AND 120),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT settings_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('fundraising.settings');
SELECT app.deny_command('fundraising.settings', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON fundraising.settings
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, words, letters, gift_aid, contact_purposes, thank_days, warn_days,
              late_days, lapse_months, updated_by),
      UPDATE (words, letters, gift_aid, contact_purposes, thank_days, warn_days, late_days,
              lapse_months, updated_by)
   ON fundraising.settings TO app_api;

-- A campaign, or an appeal inside one.
CREATE TABLE fundraising.campaign (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid,
  name text NOT NULL
    CONSTRAINT campaign_name_length CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT campaign_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  kind_key text NOT NULL CONSTRAINT campaign_kind_key CHECK (kind_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  summary text NOT NULL DEFAULT ''
    CONSTRAINT campaign_summary_length CHECK (char_length(summary) BETWEEN 0 AND 4000)
    CONSTRAINT campaign_summary_text CHECK (summary !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  starts_on date
    CONSTRAINT campaign_starts_on CHECK (starts_on >= DATE '1900-01-01' AND starts_on < DATE '2101-01-01'),
  ends_on date
    CONSTRAINT campaign_ends_on CHECK (ends_on >= DATE '1900-01-01' AND ends_on < DATE '2101-01-01'),
  target_minor bigint CONSTRAINT campaign_target_minor CHECK (target_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT campaign_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- The fund its gifts go to unless a gift says otherwise.
  fund_id uuid,
  lead_id uuid,
  -- What came of it, written when it is closed.
  close_note text NOT NULL DEFAULT ''
    CONSTRAINT campaign_close_note_length CHECK (char_length(close_note) BETWEEN 0 AND 4000)
    CONSTRAINT campaign_close_note_text CHECK (close_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, currency),
  CONSTRAINT campaign_name_once UNIQUE (tenant_id, name),
  CONSTRAINT campaign_dates CHECK (ends_on >= starts_on),
  CONSTRAINT campaign_closed CHECK ((closed_at IS NULL) = (closed_by IS NULL)),
  FOREIGN KEY (tenant_id, parent_id, currency) REFERENCES fundraising.campaign (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, lead_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, closed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX campaign_parent_id ON fundraising.campaign (tenant_id, parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX campaign_lead_id ON fundraising.campaign (tenant_id, lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX campaign_closed_by ON fundraising.campaign (tenant_id, closed_by) WHERE closed_by IS NOT NULL;
CREATE INDEX campaign_created_by ON fundraising.campaign (tenant_id, created_by);
CREATE INDEX campaign_updated_by ON fundraising.campaign (tenant_id, updated_by);
SELECT app.enable_tenant_rls('fundraising.campaign');
SELECT app.deny_command('fundraising.campaign', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.campaign
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON fundraising.campaign
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- An appeal is part of a campaign, and never of another appeal.
CREATE FUNCTION fundraising.check_campaign_parent()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- Another tenant's campaign is left to the foreign key and row-level security to refuse.
  IF NEW.parent_id = NEW.id
     OR EXISTS (SELECT FROM fundraising.campaign c
                 WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.parent_id
                   AND c.parent_id IS NOT NULL)
     OR EXISTS (SELECT FROM fundraising.campaign c
                 WHERE c.tenant_id = NEW.tenant_id AND c.parent_id = NEW.id) THEN
    RAISE EXCEPTION 'An appeal is part of a campaign that is not itself an appeal.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'campaign_one_level';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_campaign_parent BEFORE INSERT OR UPDATE OF parent_id ON fundraising.campaign
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_campaign_parent();
GRANT SELECT,
      INSERT (tenant_id, parent_id, name, kind_key, summary, starts_on, ends_on, target_minor,
              currency, fund_id, lead_id, created_by, updated_by),
      UPDATE (parent_id, name, kind_key, summary, starts_on, ends_on, target_minor, currency,
              fund_id, lead_id, close_note, closed_at, closed_by, updated_by)
   ON fundraising.campaign TO app_api;

-- Money asked of a trust, a company or a major donor, until it is won or lost.
CREATE TABLE fundraising.ask (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  party_id uuid NOT NULL,
  name text NOT NULL
    CONSTRAINT ask_name_length CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT ask_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  kind_key text NOT NULL CONSTRAINT ask_kind_key CHECK (kind_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  stage_key text NOT NULL CONSTRAINT ask_stage_key CHECK (stage_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  -- The day it reached its present stage.
  stage_since date NOT NULL
    CONSTRAINT ask_stage_since CHECK (stage_since >= DATE '1900-01-01' AND stage_since < DATE '2101-01-01'),
  amount_minor bigint CONSTRAINT ask_amount_minor CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT ask_currency CHECK (currency ~ '^[A-Z]{3}$'),
  likelihood integer NOT NULL CONSTRAINT ask_likelihood CHECK (likelihood BETWEEN 0 AND 100),
  -- When they decide, or are expected to.
  decision_on date
    CONSTRAINT ask_decision_on CHECK (decision_on >= DATE '1900-01-01' AND decision_on < DATE '2101-01-01'),
  owner_id uuid NOT NULL,
  next_step text NOT NULL DEFAULT ''
    CONSTRAINT ask_next_step_length CHECK (char_length(next_step) BETWEEN 0 AND 200)
    CONSTRAINT ask_next_step_text CHECK (next_step !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  next_on date
    CONSTRAINT ask_next_on CHECK (next_on >= DATE '1900-01-01' AND next_on < DATE '2101-01-01'),
  campaign_id uuid,
  fund_id uuid,
  note text NOT NULL DEFAULT ''
    CONSTRAINT ask_note_length CHECK (char_length(note) BETWEEN 0 AND 4000)
    CONSTRAINT ask_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- Set while its stage is one that ends it.
  closed_on date
    CONSTRAINT ask_closed_on CHECK (closed_on >= DATE '1900-01-01' AND closed_on < DATE '2101-01-01'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, campaign_id, currency) REFERENCES fundraising.campaign (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, owner_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ask_open ON fundraising.ask (tenant_id, stage_key) WHERE closed_on IS NULL;
CREATE INDEX ask_party_id ON fundraising.ask (tenant_id, party_id);
CREATE INDEX ask_owner_id ON fundraising.ask (tenant_id, owner_id);
CREATE INDEX ask_campaign_id ON fundraising.ask (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;
CREATE INDEX ask_created_by ON fundraising.ask (tenant_id, created_by);
CREATE INDEX ask_updated_by ON fundraising.ask (tenant_id, updated_by);
SELECT app.enable_tenant_rls('fundraising.ask');
SELECT app.deny_command('fundraising.ask', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.ask
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON fundraising.ask
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF party_id ON fundraising.ask
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('party_id');
-- An erasure empties the words about them, and nobody writes others. What the
-- ask is for has to say something, so it says Removed.
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF name, note, next_step ON fundraising.ask
  FOR EACH ROW WHEN (NEW.name <> 'Removed' OR NEW.note <> '' OR NEW.next_step <> '') EXECUTE FUNCTION party.refuse_erased_party('party_id');
GRANT SELECT,
      INSERT (tenant_id, party_id, name, kind_key, stage_key, stage_since, amount_minor,
              currency, likelihood, decision_on, owner_id, next_step, next_on, campaign_id,
              fund_id, note, closed_on, created_by, updated_by),
      UPDATE (party_id, name, kind_key, stage_key, stage_since, amount_minor, currency,
              likelihood, decision_on, owner_id, next_step, next_on, campaign_id, fund_id,
              note, closed_on, updated_by)
   ON fundraising.ask TO app_api;

-- A gift promised: the same amount again and again, or a total by set days.
CREATE TABLE fundraising.promise (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CONSTRAINT promise_kind CHECK (kind IN ('regular', 'pledge')),
  donor_party_id uuid NOT NULL,
  -- Each payment of a regular gift, and the whole of a pledge.
  amount_minor bigint NOT NULL CONSTRAINT promise_amount_minor CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT promise_currency CHECK (currency ~ '^[A-Z]{3}$'),
  frequency text
    CONSTRAINT promise_frequency CHECK (frequency IN ('weekly', 'monthly', 'quarterly', 'yearly')),
  method_key text NOT NULL CONSTRAINT promise_method_key CHECK (method_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  starts_on date NOT NULL
    CONSTRAINT promise_starts_on CHECK (starts_on >= DATE '1900-01-01' AND starts_on < DATE '2101-01-01'),
  ends_on date
    CONSTRAINT promise_ends_on CHECK (ends_on >= DATE '1900-01-01' AND ends_on < DATE '2101-01-01'),
  campaign_id uuid,
  fund_id uuid,
  ask_id uuid,
  note text NOT NULL DEFAULT ''
    CONSTRAINT promise_note_length CHECK (char_length(note) BETWEEN 0 AND 2000)
    CONSTRAINT promise_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- What was missed and is no longer waited for.
  waived_minor bigint NOT NULL DEFAULT 0 CONSTRAINT promise_waived_minor CHECK (waived_minor BETWEEN 0 AND 100000000000),
  -- The donor stopped it, or it will not be paid.
  stopped_on date
    CONSTRAINT promise_stopped_on CHECK (stopped_on >= DATE '1900-01-01' AND stopped_on < DATE '2101-01-01'),
  stop_reason text NOT NULL DEFAULT ''
    CONSTRAINT promise_stop_reason_length CHECK (char_length(stop_reason) BETWEEN 0 AND 200)
    CONSTRAINT promise_stop_reason_text CHECK (stop_reason !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, donor_party_id),
  CONSTRAINT promise_regular CHECK ((kind = 'regular') = (frequency IS NOT NULL)),
  CONSTRAINT promise_dates CHECK (ends_on >= starts_on),
  FOREIGN KEY (tenant_id, campaign_id, currency) REFERENCES fundraising.campaign (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, donor_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, ask_id) REFERENCES fundraising.ask (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX promise_live ON fundraising.promise (tenant_id, kind) WHERE stopped_on IS NULL;
CREATE INDEX promise_donor_party_id ON fundraising.promise (tenant_id, donor_party_id);
CREATE INDEX promise_campaign_id ON fundraising.promise (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;
CREATE INDEX promise_ask_id ON fundraising.promise (tenant_id, ask_id) WHERE ask_id IS NOT NULL;
CREATE INDEX promise_created_by ON fundraising.promise (tenant_id, created_by);
CREATE INDEX promise_updated_by ON fundraising.promise (tenant_id, updated_by);
SELECT app.enable_tenant_rls('fundraising.promise');
SELECT app.deny_command('fundraising.promise', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.promise
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON fundraising.promise
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF donor_party_id ON fundraising.promise
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF note, stop_reason ON fundraising.promise
  FOR EACH ROW WHEN (NEW.note <> '' OR NEW.stop_reason <> '') EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
GRANT SELECT,
      INSERT (tenant_id, kind, donor_party_id, amount_minor, currency, frequency, method_key,
              starts_on, ends_on, campaign_id, fund_id, ask_id, note, created_by, updated_by),
      UPDATE (donor_party_id, amount_minor, currency, frequency, method_key, starts_on,
              ends_on, campaign_id, fund_id, ask_id, note, stopped_on, stop_reason,
              waived_minor, updated_by)
   ON fundraising.promise TO app_api;

-- A day a pledge is due, and how much. The server replaces a pledge's days together.
CREATE TABLE fundraising.promise_date (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promise_id uuid NOT NULL,
  due_on date NOT NULL
    CONSTRAINT promise_date_due_on CHECK (due_on >= DATE '1900-01-01' AND due_on < DATE '2101-01-01'),
  amount_minor bigint NOT NULL CONSTRAINT promise_date_amount_minor CHECK (amount_minor BETWEEN 1 AND 100000000000),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT promise_date_once UNIQUE (tenant_id, promise_id, due_on),
  FOREIGN KEY (tenant_id, promise_id) REFERENCES fundraising.promise (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX promise_date_created_by ON fundraising.promise_date (tenant_id, created_by);
SELECT app.enable_tenant_rls('fundraising.promise_date');
SELECT app.deny_command('fundraising.promise_date', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.promise_date
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, promise_id, due_on, amount_minor, created_by)
   ON fundraising.promise_date TO app_api;

-- A gift in a will. The donor may be on the shared record or not, and the
-- estate has a name of its own either way.
CREATE TABLE fundraising.legacy (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  estate_name text NOT NULL
    CONSTRAINT legacy_estate_name_length CHECK (char_length(estate_name) BETWEEN 0 AND 200)
    CONSTRAINT legacy_estate_name_text CHECK (estate_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  donor_party_id uuid,
  -- The executor or solicitor the organisation writes to.
  contact_party_id uuid,
  share text NOT NULL
    CONSTRAINT legacy_share CHECK (share IN ('residue', 'sum', 'item', 'unknown')),
  stage_key text NOT NULL CONSTRAINT legacy_stage_key CHECK (stage_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  told_on date NOT NULL
    CONSTRAINT legacy_told_on CHECK (told_on >= DATE '1900-01-01' AND told_on < DATE '2101-01-01'),
  estimate_minor bigint CONSTRAINT legacy_estimate_minor CHECK (estimate_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT legacy_currency CHECK (currency ~ '^[A-Z]{3}$'),
  expected_on date
    CONSTRAINT legacy_expected_on CHECK (expected_on >= DATE '1900-01-01' AND expected_on < DATE '2101-01-01'),
  campaign_id uuid,
  fund_id uuid,
  note text NOT NULL DEFAULT ''
    CONSTRAINT legacy_note_length CHECK (char_length(note) BETWEEN 0 AND 4000)
    CONSTRAINT legacy_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- Set while its stage is one that ends it.
  closed_on date
    CONSTRAINT legacy_closed_on CHECK (closed_on >= DATE '1900-01-01' AND closed_on < DATE '2101-01-01'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, campaign_id, currency) REFERENCES fundraising.campaign (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, donor_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, contact_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX legacy_donor_party_id ON fundraising.legacy (tenant_id, donor_party_id) WHERE donor_party_id IS NOT NULL;
CREATE INDEX legacy_contact_party_id ON fundraising.legacy (tenant_id, contact_party_id) WHERE contact_party_id IS NOT NULL;
CREATE INDEX legacy_campaign_id ON fundraising.legacy (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;
CREATE INDEX legacy_created_by ON fundraising.legacy (tenant_id, created_by);
CREATE INDEX legacy_updated_by ON fundraising.legacy (tenant_id, updated_by);
SELECT app.enable_tenant_rls('fundraising.legacy');
SELECT app.deny_command('fundraising.legacy', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.legacy
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON fundraising.legacy
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF donor_party_id ON fundraising.legacy
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
-- An erasure takes the contact off, so staff can name another.
CREATE TRIGGER refuse_erased_contact BEFORE INSERT OR UPDATE OF contact_party_id ON fundraising.legacy
  FOR EACH ROW WHEN (NEW.contact_party_id IS NOT NULL) EXECUTE FUNCTION party.refuse_erased_party('contact_party_id');
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF estate_name, note ON fundraising.legacy
  FOR EACH ROW WHEN (NEW.estate_name <> 'Name removed' OR NEW.note <> '') EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
GRANT SELECT,
      INSERT (tenant_id, estate_name, donor_party_id, contact_party_id, share, stage_key,
              told_on, estimate_minor, currency, expected_on, campaign_id, fund_id, note,
              closed_on, created_by, updated_by),
      UPDATE (estate_name, donor_party_id, contact_party_id, share, stage_key, told_on,
              estimate_minor, currency, expected_on, campaign_id, fund_id, note, closed_on,
              updated_by)
   ON fundraising.legacy TO app_api;

-- One file of gifts taken in. The file itself is not kept.
CREATE TABLE fundraising.gift_import (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name text NOT NULL
    CONSTRAINT gift_import_file_name_length CHECK (char_length(file_name) BETWEEN 1 AND 200)
    CONSTRAINT gift_import_file_name_text CHECK (file_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  gifts integer NOT NULL CONSTRAINT gift_import_gifts CHECK (gifts BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX gift_import_created_by ON fundraising.gift_import (tenant_id, created_by);
SELECT app.enable_tenant_rls('fundraising.gift_import');
SELECT app.deny_command('fundraising.gift_import', 'UPDATE');
SELECT app.deny_command('fundraising.gift_import', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.gift_import
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT,
      INSERT (tenant_id, file_name, gifts, created_by)
   ON fundraising.gift_import TO app_api;

-- Money that came in. One recorded in error, or paid back, is taken out and
-- never deleted. A gift with no donor is one nobody can be named for, such
-- as a collection tin.
CREATE TABLE fundraising.gift (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_party_id uuid,
  received_on date NOT NULL
    CONSTRAINT gift_received_on CHECK (received_on >= DATE '1900-01-01' AND received_on < DATE '2101-01-01'),
  amount_minor bigint NOT NULL CONSTRAINT gift_amount_minor CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT gift_currency CHECK (currency ~ '^[A-Z]{3}$'),
  method_key text NOT NULL CONSTRAINT gift_method_key CHECK (method_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  -- What the bank or the platform it came through calls it, which is often
  -- the payer's name.
  reference text CONSTRAINT gift_reference CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  campaign_id uuid,
  fund_id uuid,
  -- What the donor said it is for, where they did.
  restriction text NOT NULL DEFAULT ''
    CONSTRAINT gift_restriction_length CHECK (char_length(restriction) BETWEEN 0 AND 500)
    CONSTRAINT gift_restriction_text CHECK (restriction !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  promise_id uuid,
  legacy_id uuid,
  ask_id uuid,
  -- What the donor got back for it, which limits Gift Aid.
  benefit_minor bigint NOT NULL DEFAULT 0 CONSTRAINT gift_benefit_minor CHECK (benefit_minor BETWEEN 0 AND 100000000000),
  -- Why Gift Aid can never be claimed on it, where a person has said so.
  gift_aid_bar text
    CONSTRAINT gift_gift_aid_bar CHECK (
      gift_aid_bar IN ('payment', 'raffle', 'company', 'behalf', 'voucher', 'conditions', 'declined')),
  thanks_wanted boolean NOT NULL DEFAULT true,
  note text NOT NULL DEFAULT ''
    CONSTRAINT gift_note_length CHECK (char_length(note) BETWEEN 0 AND 2000)
    CONSTRAINT gift_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  import_id uuid,
  status text NOT NULL DEFAULT 'recorded'
    CONSTRAINT gift_status CHECK (status IN ('recorded', 'voided')),
  void_reason text
    CONSTRAINT gift_void_reason CHECK (void_reason IN ('mistake', 'refunded', 'bounced')),
  voided_at timestamptz,
  voided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT gift_one_source CHECK (num_nonnulls(promise_id, legacy_id, ask_id) <= 1),
  CONSTRAINT gift_voided CHECK (
    (status = 'voided') = (voided_at IS NOT NULL) AND (voided_at IS NULL) = (voided_by IS NULL)
    AND (voided_at IS NULL) = (void_reason IS NULL)),
  FOREIGN KEY (tenant_id, campaign_id, currency) REFERENCES fundraising.campaign (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, donor_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, promise_id) REFERENCES fundraising.promise (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, legacy_id) REFERENCES fundraising.legacy (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, ask_id) REFERENCES fundraising.ask (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, import_id) REFERENCES fundraising.gift_import (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, voided_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX gift_recent ON fundraising.gift (tenant_id, received_on DESC, id);
CREATE INDEX gift_donor ON fundraising.gift (tenant_id, donor_party_id, received_on DESC)
  WHERE donor_party_id IS NOT NULL;
CREATE INDEX gift_reference ON fundraising.gift (tenant_id, reference) WHERE reference IS NOT NULL;
CREATE INDEX gift_fund ON fundraising.gift (tenant_id, fund_id) WHERE fund_id IS NOT NULL;
CREATE INDEX gift_campaign_id ON fundraising.gift (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;
CREATE INDEX gift_promise_id ON fundraising.gift (tenant_id, promise_id) WHERE promise_id IS NOT NULL;
CREATE INDEX gift_legacy_id ON fundraising.gift (tenant_id, legacy_id) WHERE legacy_id IS NOT NULL;
CREATE INDEX gift_ask_id ON fundraising.gift (tenant_id, ask_id) WHERE ask_id IS NOT NULL;
CREATE INDEX gift_import_id ON fundraising.gift (tenant_id, import_id) WHERE import_id IS NOT NULL;
CREATE INDEX gift_voided_by ON fundraising.gift (tenant_id, voided_by) WHERE voided_by IS NOT NULL;
CREATE INDEX gift_created_by ON fundraising.gift (tenant_id, created_by);
CREATE INDEX gift_updated_by ON fundraising.gift (tenant_id, updated_by);
SELECT app.enable_tenant_rls('fundraising.gift');
SELECT app.deny_command('fundraising.gift', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.gift
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON fundraising.gift
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF donor_party_id ON fundraising.gift
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF note, restriction, reference ON fundraising.gift
  FOR EACH ROW WHEN (NEW.note <> '' OR NEW.restriction <> '' OR NEW.reference IS NOT NULL) EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
GRANT SELECT,
      INSERT (tenant_id, donor_party_id, received_on, amount_minor, currency, method_key,
              reference, campaign_id, fund_id, restriction, promise_id, legacy_id, ask_id,
              benefit_minor, gift_aid_bar, thanks_wanted, note, import_id, created_by,
              updated_by),
      UPDATE (donor_party_id, received_on, amount_minor, currency, method_key, reference,
              campaign_id, fund_id, restriction, promise_id, legacy_id, ask_id, benefit_minor,
              gift_aid_bar, thanks_wanted, note, status, void_reason, voided_at, voided_by,
              updated_by)
   ON fundraising.gift TO app_api;

-- A donor's Gift Aid declaration: for one gift, or for every gift from a
-- day on. The words are those the donor agreed to, and the name and home
-- address are as they gave them, because a claim needs both and the shared
-- record holds no home address. A donor may end one, and it then stays for
-- the gifts before that day.
CREATE TABLE fundraising.declaration (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_party_id uuid NOT NULL,
  way text NOT NULL CONSTRAINT declaration_way CHECK (way IN ('paper', 'online', 'spoken')),
  given_on date NOT NULL
    CONSTRAINT declaration_given_on CHECK (given_on >= DATE '1900-01-01' AND given_on < DATE '2101-01-01'),
  -- The one gift it is for, or none where it covers every gift from from_on.
  gift_id uuid,
  from_on date
    CONSTRAINT declaration_from_on CHECK (from_on >= DATE '1900-01-01' AND from_on < DATE '2101-01-01'),
  wording text NOT NULL
    CONSTRAINT declaration_wording_length CHECK (char_length(wording) BETWEEN 0 AND 4000)
    CONSTRAINT declaration_wording_text CHECK (wording !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  title text
    CONSTRAINT declaration_title_length CHECK (char_length(title) BETWEEN 0 AND 20)
    CONSTRAINT declaration_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  first_name text
    CONSTRAINT declaration_first_name_length CHECK (char_length(first_name) BETWEEN 1 AND 35)
    CONSTRAINT declaration_first_name_text CHECK (first_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  last_name text
    CONSTRAINT declaration_last_name_length CHECK (char_length(last_name) BETWEEN 1 AND 35)
    CONSTRAINT declaration_last_name_text CHECK (last_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  house text
    CONSTRAINT declaration_house_length CHECK (char_length(house) BETWEEN 1 AND 40)
    CONSTRAINT declaration_house_text CHECK (house !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  address text
    CONSTRAINT declaration_address_length CHECK (char_length(address) BETWEEN 0 AND 300)
    CONSTRAINT declaration_address_text CHECK (address !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- None for an address outside the United Kingdom.
  postcode text CONSTRAINT declaration_postcode CHECK (postcode ~ '^[A-Z]{1,2}[0-9][0-9A-Z]? [0-9][A-Z]{2}$'),
  overseas boolean NOT NULL DEFAULT false,
  -- When a spoken declaration was confirmed to the donor in writing.
  confirmed_on date
    CONSTRAINT declaration_confirmed_on CHECK (confirmed_on >= DATE '1900-01-01' AND confirmed_on < DATE '2101-01-01'),
  ended_on date
    CONSTRAINT declaration_ended_on CHECK (ended_on >= DATE '1900-01-01' AND ended_on < DATE '2101-01-01'),
  -- Kept through an erasure until this day, because Gift Aid was claimed on it.
  keep_until date,
  emptied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT declaration_covers CHECK (num_nonnulls(gift_id, from_on) = 1),
  CONSTRAINT declaration_confirmed CHECK (confirmed_on IS NULL OR way = 'spoken'),
  CONSTRAINT declaration_named CHECK (
    emptied_at IS NOT NULL
    OR (first_name IS NOT NULL AND last_name IS NOT NULL AND house IS NOT NULL
        AND title IS NOT NULL AND address IS NOT NULL AND (postcode IS NULL) = overseas)),
  CONSTRAINT declaration_emptied CHECK (
    emptied_at IS NULL
    OR num_nonnulls(title, first_name, last_name, house, address, postcode) = 0),
  FOREIGN KEY (tenant_id, donor_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, gift_id) REFERENCES fundraising.gift (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX declaration_gift_once ON fundraising.declaration (tenant_id, gift_id)
  WHERE gift_id IS NOT NULL AND ended_on IS NULL;
CREATE INDEX declaration_keep ON fundraising.declaration (tenant_id, keep_until) WHERE emptied_at IS NULL;
CREATE INDEX declaration_donor_party_id ON fundraising.declaration (tenant_id, donor_party_id);
CREATE INDEX declaration_created_by ON fundraising.declaration (tenant_id, created_by);
CREATE INDEX declaration_updated_by ON fundraising.declaration (tenant_id, updated_by);
SELECT app.enable_tenant_rls('fundraising.declaration');
SELECT app.deny_command('fundraising.declaration', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.declaration
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON fundraising.declaration
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF donor_party_id ON fundraising.declaration
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF title, first_name, last_name, house, address, postcode ON fundraising.declaration
  FOR EACH ROW WHEN (NEW.emptied_at IS NULL) EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
GRANT SELECT,
      INSERT (tenant_id, donor_party_id, way, given_on, gift_id, from_on, wording, title,
              first_name, last_name, house, address, postcode, overseas, confirmed_on,
              created_by, updated_by),
      UPDATE (donor_party_id, title, first_name, last_name, house, address, postcode, overseas,
              confirmed_on, ended_on, keep_until, emptied_at, updated_by)
   ON fundraising.declaration TO app_api;

-- A claim to HMRC. Fairfold sends nothing: a person downloads the schedule,
-- sends it and says when they did. One claim is made up at a time.
CREATE TABLE fundraising.claim (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number integer NOT NULL CONSTRAINT claim_number CHECK (number BETWEEN 1 AND 100000),
  status text NOT NULL DEFAULT 'draft'
    CONSTRAINT claim_status CHECK (status IN ('draft', 'sent', 'settled')),
  to_on date NOT NULL
    CONSTRAINT claim_to_on CHECK (to_on >= DATE '1900-01-01' AND to_on < DATE '2101-01-01'),
  -- What HMRC adds for the basic rate when the claim is made: 20 means 20/80 of a gift.
  rate_percent integer NOT NULL CONSTRAINT claim_rate CHECK (rate_percent BETWEEN 1 AND 60),
  sent_on date
    CONSTRAINT claim_sent_on CHECK (sent_on >= DATE '1900-01-01' AND sent_on < DATE '2101-01-01'),
  hmrc_reference text
    CONSTRAINT claim_hmrc_reference CHECK (hmrc_reference ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  settled_on date
    CONSTRAINT claim_settled_on CHECK (settled_on >= DATE '1900-01-01' AND settled_on < DATE '2101-01-01'),
  received_minor bigint CONSTRAINT claim_received_minor CHECK (received_minor BETWEEN 0 AND 100000000000),
  note text NOT NULL DEFAULT ''
    CONSTRAINT claim_note_length CHECK (char_length(note) BETWEEN 0 AND 2000)
    CONSTRAINT claim_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT claim_number_once UNIQUE (tenant_id, number),
  CONSTRAINT claim_sent CHECK ((status = 'draft') = (sent_on IS NULL)),
  CONSTRAINT claim_settled CHECK (
    (status = 'settled') = (settled_on IS NOT NULL) AND (settled_on IS NULL) = (received_minor IS NULL)),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX claim_one_draft ON fundraising.claim (tenant_id) WHERE status = 'draft';
CREATE INDEX claim_created_by ON fundraising.claim (tenant_id, created_by);
CREATE INDEX claim_updated_by ON fundraising.claim (tenant_id, updated_by);
SELECT app.enable_tenant_rls('fundraising.claim');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.claim
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON fundraising.claim
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- A claim goes from draft to sent to settled. Sent by mistake, it can go
-- back a step; only a draft is deleted.
CREATE FUNCTION fundraising.check_claim_draft()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'Only a claim that has not been sent is deleted.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'claim_is_sent';
  END IF;
  RETURN OLD;
END
$function$;
CREATE TRIGGER check_claim_draft BEFORE DELETE ON fundraising.claim
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_claim_draft();
GRANT SELECT, DELETE,
      INSERT (tenant_id, number, to_on, rate_percent, note, created_by, updated_by),
      UPDATE (status, to_on, sent_on, hmrc_reference, settled_on, received_minor, note,
              updated_by)
   ON fundraising.claim TO app_api;

-- One gift on a claim, with the donor as HMRC was told of them; or a gift
-- claimed on before and since paid back, whose tax the claim gives back.
CREATE TABLE fundraising.claim_line (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL,
  gift_id uuid NOT NULL,
  declaration_id uuid NOT NULL,
  donor_party_id uuid NOT NULL,
  kind text NOT NULL CONSTRAINT claim_line_kind CHECK (kind IN ('gift', 'adjustment')),
  donation_minor bigint NOT NULL CONSTRAINT claim_line_donation_minor CHECK (donation_minor BETWEEN 1 AND 100000000000),
  given_on date NOT NULL
    CONSTRAINT claim_line_given_on CHECK (given_on >= DATE '1900-01-01' AND given_on < DATE '2101-01-01'),
  title text
    CONSTRAINT claim_line_title_length CHECK (char_length(title) BETWEEN 0 AND 20)
    CONSTRAINT claim_line_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  first_name text
    CONSTRAINT claim_line_first_name_length CHECK (char_length(first_name) BETWEEN 1 AND 35)
    CONSTRAINT claim_line_first_name_text CHECK (first_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  last_name text
    CONSTRAINT claim_line_last_name_length CHECK (char_length(last_name) BETWEEN 1 AND 35)
    CONSTRAINT claim_line_last_name_text CHECK (last_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  house text
    CONSTRAINT claim_line_house_length CHECK (char_length(house) BETWEEN 1 AND 40)
    CONSTRAINT claim_line_house_text CHECK (house !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- None for an address outside the United Kingdom.
  postcode text CONSTRAINT claim_line_postcode CHECK (postcode ~ '^[A-Z]{1,2}[0-9][0-9A-Z]? [0-9][A-Z]{2}$'),
  overseas boolean NOT NULL DEFAULT false,
  -- Kept through an erasure until this day.
  keep_until date,
  emptied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT claim_line_once UNIQUE (tenant_id, gift_id, kind),
  CONSTRAINT claim_line_emptied CHECK (
    emptied_at IS NULL OR num_nonnulls(title, first_name, last_name, house, postcode) = 0),
  FOREIGN KEY (tenant_id, claim_id) REFERENCES fundraising.claim (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, gift_id) REFERENCES fundraising.gift (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, declaration_id) REFERENCES fundraising.declaration (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, donor_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX claim_line_claim ON fundraising.claim_line (tenant_id, claim_id, given_on, id);
CREATE INDEX claim_line_keep ON fundraising.claim_line (tenant_id, keep_until) WHERE emptied_at IS NULL;
CREATE INDEX claim_line_declaration_id ON fundraising.claim_line (tenant_id, declaration_id);
CREATE INDEX claim_line_donor_party_id ON fundraising.claim_line (tenant_id, donor_party_id);
CREATE INDEX claim_line_created_by ON fundraising.claim_line (tenant_id, created_by);
SELECT app.enable_tenant_rls('fundraising.claim_line');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.claim_line
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
-- Tax claimed on a gift since paid back is given back whoever gave it.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF donor_party_id ON fundraising.claim_line
  FOR EACH ROW WHEN (NEW.kind = 'gift') EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF title, first_name, last_name, house, postcode ON fundraising.claim_line
  FOR EACH ROW WHEN (NEW.emptied_at IS NULL) EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');

-- A line is added or taken out only while its claim is a draft. A claim
-- this session cannot see is left to the foreign keys to refuse.
CREATE FUNCTION fundraising.check_claim_line()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  claim uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.claim_id ELSE NEW.claim_id END;
BEGIN
  PERFORM FROM fundraising.claim c
    WHERE c.tenant_id = tenant AND c.id = claim AND c.status <> 'draft';
  IF FOUND THEN
    RAISE EXCEPTION 'A claim that has been sent keeps its lines.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'claim_is_sent';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_claim_line BEFORE INSERT OR DELETE ON fundraising.claim_line
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_claim_line();

-- A gift that is on a claim keeps what HMRC was told: its donor, day,
-- amount and what the donor got back. It can still be taken out, which the
-- next claim puts right. A merge of two records moves the donor of both.
CREATE FUNCTION fundraising.check_gift_change()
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
CREATE TRIGGER check_gift_change BEFORE UPDATE ON fundraising.gift
  FOR EACH ROW EXECUTE FUNCTION fundraising.check_gift_change();

GRANT SELECT, DELETE,
      INSERT (tenant_id, claim_id, gift_id, declaration_id, donor_party_id, kind,
              donation_minor, given_on, title, first_name, last_name, house, postcode,
              overseas, created_by),
      UPDATE (donor_party_id, keep_until)
   ON fundraising.claim_line TO app_api;

-- Which declaration covers each gift, and the claim it is on. A confirmed
-- declaration comes before one still to be confirmed, and one made for the
-- gift itself before one that covers many. Whether a gift is too late, or
-- its donor is not a person, is for the server to say. Row-level security
-- applies through security_invoker.
CREATE VIEW fundraising.gift_aid WITH (security_invoker = true) AS
SELECT g.tenant_id, g.id AS gift_id, d.id AS declaration_id, d.unconfirmed,
       l.claim_id, c.number AS claim_number, c.status AS claim_status,
       a.claim_id AS given_back_claim_id
  FROM fundraising.gift g
  LEFT JOIN LATERAL (
    SELECT x.id, x.way = 'spoken' AND x.confirmed_on IS NULL AS unconfirmed
      FROM fundraising.declaration x
     WHERE x.tenant_id = g.tenant_id AND x.donor_party_id = g.donor_party_id
       AND x.emptied_at IS NULL
       AND ((x.gift_id = g.id AND x.ended_on IS NULL)
            OR (x.from_on <= g.received_on
                AND (x.ended_on IS NULL OR g.received_on < x.ended_on)))
     ORDER BY 2, x.gift_id IS NULL, x.given_on DESC, x.id
     LIMIT 1) d ON true
  LEFT JOIN fundraising.claim_line l
    ON l.tenant_id = g.tenant_id AND l.gift_id = g.id AND l.kind = 'gift'
  LEFT JOIN fundraising.claim c ON c.tenant_id = l.tenant_id AND c.id = l.claim_id
  LEFT JOIN fundraising.claim_line a
    ON a.tenant_id = g.tenant_id AND a.gift_id = g.id AND a.kind = 'adjustment';
GRANT SELECT ON fundraising.gift_aid TO app_api;

-- A thank-you: an email the worker sends through the platform's checked
-- sender (ADR 0033), a letter printed here, or one somebody says they gave.
CREATE TABLE fundraising.letter (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  donor_party_id uuid NOT NULL,
  way text NOT NULL CONSTRAINT letter_way CHECK (way IN ('email', 'print', 'noted')),
  template_key text CONSTRAINT letter_template_key CHECK (template_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  person_id uuid,
  subject text
    CONSTRAINT letter_subject_length CHECK (char_length(subject) BETWEEN 1 AND 200)
    CONSTRAINT letter_subject_text CHECK (subject !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  body text
    CONSTRAINT letter_body_length CHECK (char_length(body) BETWEEN 0 AND 8000)
    CONSTRAINT letter_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL
    CONSTRAINT letter_status CHECK (
      status IN ('waiting', 'sent', 'skipped', 'failed', 'printed', 'noted')),
  outcome_code text CONSTRAINT letter_outcome CHECK (outcome_code ~ '^[a-z][a-z0-9_]{1,59}$'),
  sent_on date NOT NULL
    CONSTRAINT letter_sent_on CHECK (sent_on >= DATE '1900-01-01' AND sent_on < DATE '2101-01-01'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT letter_way_status CHECK (
    CASE way WHEN 'email' THEN status IN ('waiting', 'sent', 'skipped', 'failed')
             WHEN 'print' THEN status = 'printed' ELSE status = 'noted' END),
  FOREIGN KEY (tenant_id, donor_party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX letter_recent ON fundraising.letter (tenant_id, created_at DESC, id);
CREATE INDEX letter_donor_party_id ON fundraising.letter (tenant_id, donor_party_id);
CREATE INDEX letter_person_id ON fundraising.letter (tenant_id, person_id) WHERE person_id IS NOT NULL;
CREATE INDEX letter_created_by ON fundraising.letter (tenant_id, created_by);
SELECT app.enable_tenant_rls('fundraising.letter');
SELECT app.deny_command('fundraising.letter', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON fundraising.letter
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF donor_party_id ON fundraising.letter
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
CREATE TRIGGER refuse_erased_person BEFORE INSERT OR UPDATE OF person_id ON fundraising.letter
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF subject, body ON fundraising.letter
  FOR EACH ROW WHEN (NEW.subject IS NOT NULL OR NEW.body IS NOT NULL) EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
GRANT SELECT,
      INSERT (tenant_id, donor_party_id, way, template_key, person_id, subject, body, status,
              sent_on, created_by),
      UPDATE (donor_party_id, person_id)
   ON fundraising.letter TO app_api;

CREATE TABLE fundraising.letter_gift (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  letter_id uuid NOT NULL,
  gift_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT letter_gift_once UNIQUE (tenant_id, letter_id, gift_id),
  FOREIGN KEY (tenant_id, letter_id) REFERENCES fundraising.letter (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, gift_id) REFERENCES fundraising.gift (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX letter_gift_gift_id ON fundraising.letter_gift (tenant_id, gift_id);
SELECT app.enable_tenant_rls('fundraising.letter_gift');
SELECT app.deny_command('fundraising.letter_gift', 'UPDATE');
SELECT app.deny_command('fundraising.letter_gift', 'DELETE');
GRANT SELECT, INSERT (tenant_id, letter_id, gift_id) ON fundraising.letter_gift TO app_api;

-- A task on an ask (migration 0305).
CREATE TABLE fundraising.ask_task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  ask_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT ask_task_once UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.task (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, ask_id) REFERENCES fundraising.ask (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ask_task_ask_id ON fundraising.ask_task (tenant_id, ask_id);
SELECT app.enable_tenant_rls('fundraising.ask_task');
SELECT app.deny_command('fundraising.ask_task', 'UPDATE');
SELECT app.deny_command('fundraising.ask_task', 'DELETE');
GRANT SELECT, INSERT (tenant_id, task_id, ask_id) ON fundraising.ask_task TO app_api;

-- Subject access, which the worker answers, includes everything here about
-- a supporter who is a person. Sending a thank-you writes what came of it.
GRANT SELECT ON fundraising.ask, fundraising.promise, fundraising.promise_date, fundraising.legacy,
  fundraising.gift, fundraising.declaration, fundraising.claim, fundraising.claim_line,
  fundraising.letter, fundraising.letter_gift
  TO app_worker;
GRANT UPDATE (status, outcome_code) ON fundraising.letter TO app_worker;
-- An erasure, which the worker also runs, empties the words about them, and
-- the declarations that nothing was claimed on.
GRANT UPDATE (name, note, next_step) ON fundraising.ask TO app_worker;
GRANT UPDATE (note, stop_reason, stopped_on) ON fundraising.promise TO app_worker;
GRANT UPDATE (estate_name, note, contact_party_id) ON fundraising.legacy TO app_worker;
GRANT UPDATE (note, restriction, reference) ON fundraising.gift TO app_worker;
GRANT UPDATE (title, first_name, last_name, house, address, postcode, emptied_at)
   ON fundraising.declaration TO app_worker;
GRANT UPDATE (subject, body) ON fundraising.letter TO app_worker;
-- They leave a claim that has not been sent; the trigger holds the rest.
GRANT DELETE ON fundraising.claim_line TO app_worker;

-- The warehouse reads amounts, dates and codes: never a note, a letter, or
-- the name and address on a declaration.
GRANT SELECT (tenant_id, words) ON fundraising.settings TO app_warehouse;
GRANT SELECT (tenant_id, id, parent_id, name, kind_key, starts_on, ends_on, target_minor, currency,
              fund_id, closed_at)
   ON fundraising.campaign TO app_warehouse;
GRANT SELECT (tenant_id, id, party_id, name, kind_key, stage_key, stage_since, amount_minor, currency,
              likelihood, decision_on, campaign_id, fund_id, closed_on, created_at)
   ON fundraising.ask TO app_warehouse;
GRANT SELECT (tenant_id, id, kind, donor_party_id, amount_minor, currency, frequency, method_key,
              starts_on, ends_on, campaign_id, fund_id, stopped_on)
   ON fundraising.promise TO app_warehouse;
GRANT SELECT (tenant_id, id, share, stage_key, told_on, estimate_minor, currency, expected_on,
              campaign_id, fund_id, closed_on)
   ON fundraising.legacy TO app_warehouse;
GRANT SELECT (tenant_id, id, donor_party_id, received_on, amount_minor, currency, method_key,
              campaign_id, fund_id, promise_id, legacy_id, ask_id, status, created_at)
   ON fundraising.gift TO app_warehouse;
GRANT SELECT (tenant_id, id, number, status, to_on, rate_percent, sent_on, settled_on, received_minor)
   ON fundraising.claim TO app_warehouse;
GRANT SELECT (tenant_id, id, claim_id, gift_id, kind, donation_minor, given_on)
   ON fundraising.claim_line TO app_warehouse;

SELECT pgboss.create_queue('fundraising.letter_email.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('fundraising.letter_email',
  '{"policy": "exclusive", "deadLetter": "fundraising.letter_email.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('fundraising.letter_email.dead', 'tenant'), ('fundraising.letter_email', 'tenant');
