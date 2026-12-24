-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0449, up: terms, what members owe and what they have paid, and
-- the emails they are sent (ADR 0078).
--
-- A term is the time someone is a member for, in one grade. Terms of one
-- member never overlap, so who was a member on any day can be counted. A
-- charge is an amount due: a subscription, a joining fee, a place at an event
-- or something else. A subscription charge says which days it pays for, and
-- paying it in full makes that term. Fairfold takes no money (ADR 0041):
-- staff record a payment that reached the organisation's own account, and a
-- mistake is put right with a second entry, never by changing the first.

CREATE TABLE membership.term (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL,
  grade_id uuid NOT NULL,
  starts_on date NOT NULL,
  -- Null for life. A term someone cuts short by leaving ends the day they left.
  ends_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, member_id, starts_on),
  CONSTRAINT term_days CHECK (ends_on >= starts_on),
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, grade_id) REFERENCES membership.grade (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX term_created_by ON membership.term (tenant_id, created_by);
CREATE INDEX term_updated_by ON membership.term (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.term');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.term
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.term
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX term_ends_on ON membership.term (tenant_id, ends_on);
CREATE INDEX term_starts_on ON membership.term (tenant_id, starts_on);
CREATE INDEX term_grade ON membership.term (tenant_id, grade_id);
CREATE FUNCTION membership.keep_terms_apart()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF EXISTS (
       SELECT FROM membership.term AS t
        WHERE t.tenant_id = NEW.tenant_id AND t.member_id = NEW.member_id AND t.id <> NEW.id
          AND pg_catalog.daterange(t.starts_on, t.ends_on, '[]')
              OPERATOR(pg_catalog.&&) pg_catalog.daterange(NEW.starts_on, NEW.ends_on, '[]')) THEN
    RAISE EXCEPTION 'A member has one term at a time.' USING ERRCODE = 'exclusion_violation';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_terms_apart BEFORE INSERT OR UPDATE ON membership.term
  FOR EACH ROW EXECUTE FUNCTION membership.keep_terms_apart();
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON membership.term
  FOR EACH ROW EXECUTE FUNCTION membership.keep_erased(
    '{}', 'member_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, member_id, grade_id, starts_on, ends_on, created_by, updated_by),
      UPDATE (member_id, grade_id, starts_on, ends_on, updated_by)
   ON membership.term TO app_api;
GRANT SELECT ON membership.term TO app_worker;

CREATE TABLE membership.charge (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('subscription', 'joining', 'event', 'other')),
  -- What it is for, as the member reads it.
  words text NOT NULL DEFAULT '' CHECK (char_length(words) <= 200)
    CONSTRAINT charge_words_text CHECK (words = '' OR words !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 1000000000),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  due_on date NOT NULL,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'paid', 'written_off', 'cancelled')),
  settled_on date,
  write_off_reason_id uuid,
  -- The term a subscription pays for, made once it is paid in full.
  grade_id uuid,
  covers_from date,
  covers_to date,
  term_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Null where the daily job asked for it.
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT charge_settled CHECK ((settled_on IS NULL) = (status = 'open')),
  CONSTRAINT charge_written_off CHECK ((write_off_reason_id IS NOT NULL) = (status = 'written_off')),
  CONSTRAINT charge_covers CHECK (
    (kind = 'subscription') = (grade_id IS NOT NULL AND covers_from IS NOT NULL)
    AND (kind = 'subscription' OR (covers_to IS NULL AND term_id IS NULL))),
  CONSTRAINT charge_covers_days CHECK (covers_to >= covers_from),
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, write_off_reason_id) REFERENCES membership.list_item (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, grade_id) REFERENCES membership.grade (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, term_id) REFERENCES membership.term (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX charge_created_by ON membership.charge (tenant_id, created_by)
  WHERE created_by IS NOT NULL;
CREATE INDEX charge_updated_by ON membership.charge (tenant_id, updated_by)
  WHERE updated_by IS NOT NULL;
SELECT app.enable_tenant_rls('membership.charge');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.charge
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.charge
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX charge_member ON membership.charge (tenant_id, member_id, due_on);
CREATE INDEX charge_status ON membership.charge (tenant_id, status, due_on, id);
CREATE INDEX charge_grade ON membership.charge (tenant_id, grade_id)
  WHERE grade_id IS NOT NULL;
CREATE INDEX charge_term ON membership.charge (tenant_id, term_id)
  WHERE term_id IS NOT NULL;
CREATE INDEX charge_write_off_reason ON membership.charge (tenant_id, write_off_reason_id)
  WHERE write_off_reason_id IS NOT NULL;
-- One subscription is asked for each term.
CREATE UNIQUE INDEX charge_one_a_term ON membership.charge (tenant_id, member_id, covers_from)
  WHERE kind = 'subscription' AND status IN ('open', 'paid');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON membership.charge
  FOR EACH ROW EXECUTE FUNCTION membership.keep_erased(
    '{"words": "", "status": "cancelled"}', 'member_id', 'settled_on');
SELECT app.deny_command('membership.charge', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, member_id, kind, words, amount_minor, currency, due_on, grade_id,
              covers_from, covers_to, term_id, created_by, updated_by),
      UPDATE (member_id, words, amount_minor, due_on, status, settled_on, write_off_reason_id,
              grade_id, covers_from, covers_to, term_id, updated_by)
   ON membership.charge TO app_api;
GRANT SELECT ON membership.charge TO app_worker;
GRANT UPDATE (words, status, settled_on) ON membership.charge TO app_worker;
-- The daily job asks for the next term's subscription.
GRANT INSERT (tenant_id, member_id, kind, words, amount_minor, currency, due_on, grade_id,
              covers_from, covers_to)
   ON membership.charge TO app_worker;

CREATE TABLE membership.payment (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  charge_id uuid NOT NULL,
  -- A refund, or an entry that puts a mistake right, is below nought.
  amount_minor bigint NOT NULL
    CHECK (amount_minor <> 0 AND amount_minor BETWEEN -1000000000 AND 1000000000),
  kind text NOT NULL CHECK (kind IN ('payment', 'refund', 'correction')),
  paid_on date NOT NULL,
  method_id uuid,
  reference text NOT NULL DEFAULT '' CHECK (char_length(reference) <= 100)
    CONSTRAINT payment_reference_text CHECK (reference = '' OR reference !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The entry a correction takes back, which can happen once.
  corrects_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT payment_sign CHECK (
    (kind = 'payment' AND amount_minor > 0) OR (kind = 'refund' AND amount_minor < 0)
    OR kind = 'correction'),
  CONSTRAINT payment_corrects CHECK ((kind = 'correction') = (corrects_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, charge_id) REFERENCES membership.charge (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, corrects_id) REFERENCES membership.payment (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, method_id) REFERENCES membership.list_item (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX payment_created_by ON membership.payment (tenant_id, created_by);
SELECT app.enable_tenant_rls('membership.payment');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.payment
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.payment
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX payment_charge ON membership.payment (tenant_id, charge_id, paid_on);
CREATE INDEX payment_paid_on ON membership.payment (tenant_id, paid_on);
CREATE INDEX payment_method ON membership.payment (tenant_id, method_id)
  WHERE method_id IS NOT NULL;
CREATE UNIQUE INDEX payment_corrected_once ON membership.payment (tenant_id, corrects_id)
  WHERE corrects_id IS NOT NULL;
SELECT app.deny_command('membership.payment', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, charge_id, amount_minor, kind, paid_on, method_id, reference, corrects_id,
              created_by)
   ON membership.payment TO app_api;
GRANT SELECT, UPDATE (reference) ON membership.payment TO app_worker;

-- An email to a member, or to the people who look after an organisation's
-- membership. It asks them to sign in and gives no amount. A reminder about
-- one term's end is written once for each day the settings name, which step
-- holds: how many days after the end it was, below nought before it.
CREATE TABLE membership.notice (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL,
  person_id uuid NOT NULL,
  kind text NOT NULL
    CHECK (kind IN ('application', 'renewal', 'reminder', 'charge', 'ended', 'event', 'development')),
  term_id uuid,
  step integer CHECK (step BETWEEN -180 AND 365),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  outcome_code text CHECK (outcome_code IN ('no_recipient', 'delivery_failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, term_id, person_id, step),
  CONSTRAINT notice_outcome CHECK ((status IN ('pending', 'sent')) = (outcome_code IS NULL)),
  -- A renewal or a reminder outlives a term that somebody left before it began.
  CONSTRAINT notice_term CHECK (
    (term_id IS NULL OR kind IN ('renewal', 'reminder'))
    AND (term_id IS NULL) = (step IS NULL)),
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, term_id) REFERENCES membership.term (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('membership.notice');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.notice
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.notice
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX notice_member ON membership.notice (tenant_id, member_id, created_at);
CREATE INDEX notice_person ON membership.notice (tenant_id, person_id);
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON membership.notice
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
SELECT app.deny_command('membership.notice', 'DELETE');
GRANT SELECT, INSERT (tenant_id, member_id, person_id, kind),
      UPDATE (member_id, person_id, term_id, step)
   ON membership.notice TO app_api;
GRANT SELECT, INSERT (tenant_id, member_id, person_id, kind, term_id, step),
      UPDATE (status, outcome_code)
   ON membership.notice TO app_worker;

SELECT pgboss.create_queue('platform.membership_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.membership_fan_out',
  '{"policy": "standard", "deadLetter": "platform.membership_fan_out.dead"}');
SELECT pgboss.create_queue('membership.daily_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('membership.daily_scan',
  '{"policy": "standard", "deadLetter": "membership.daily_scan.dead"}');
SELECT pgboss.create_queue('membership.notice_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('membership.notice_send',
  '{"policy": "exclusive", "deadLetter": "membership.notice_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.membership_fan_out.dead', 'platform'),
         ('platform.membership_fan_out', 'platform'),
         ('membership.daily_scan.dead', 'tenant'), ('membership.daily_scan', 'tenant'),
         ('membership.notice_send.dead', 'tenant'), ('membership.notice_send', 'tenant');
