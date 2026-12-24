-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0448, up: the membership schema (ADR 0016, ADR 0078), the
-- Membership tool's own: how an organisation runs its membership, its
-- grades, its members and their applications.
--
-- A member is a person or an organisation in the shared record, and holds
-- one row here for as long as they are known to the tool, whatever they come
-- to be. Everything named is the organisation's own: its grades, what they
-- cost, its lists, and the words people read when they join.
--
-- A status says what people decided: applying, a member, lapsed, left or
-- refused. Whether a member is paid up is worked out from their terms
-- (migration 0449) and is never stored, so nobody lapses overnight.

CREATE SCHEMA membership AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA membership FROM PUBLIC;
GRANT USAGE ON SCHEMA membership TO app_api, app_worker;

-- One row for a tenant that has set the tool up.
CREATE TABLE membership.setting (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- What its prices are in: the organisation's own currency when they were last saved.
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- What anyone reads above the grades on the portal.
  intro text NOT NULL DEFAULT '' CHECK (char_length(intro) <= 2000)
    CONSTRAINT setting_intro_text CHECK (intro = '' OR intro !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- How to pay, such as the account to pay into. Members read it beside what they owe.
  pay_words text NOT NULL DEFAULT '' CHECK (char_length(pay_words) <= 1000)
    CONSTRAINT setting_pay_words_text CHECK (pay_words = '' OR pay_words !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- Whether everyone renews on one date, or each a term after they joined.
  year_kind text NOT NULL DEFAULT 'joined' CHECK (year_kind IN ('joined', 'fixed')),
  year_month integer NOT NULL DEFAULT 1 CHECK (year_month BETWEEN 1 AND 12),
  -- With one date for all, whether someone who joins part way through pays for the months left.
  part_year boolean NOT NULL DEFAULT false,
  -- Whether a new member's first term waits until they have paid.
  starts_when_paid boolean NOT NULL DEFAULT false,
  pay_days integer NOT NULL DEFAULT 30 CHECK (pay_days BETWEEN 0 AND 180),
  -- How long before a term ends the next one is asked for.
  renew_days integer NOT NULL DEFAULT 45 CHECK (renew_days BETWEEN 0 AND 180),
  -- The days before and after a term ends that someone who has not renewed is written to.
  remind_before integer[] NOT NULL DEFAULT '{14}'
    CONSTRAINT setting_remind_before CHECK (cardinality(remind_before) <= 5
      AND array_position(remind_before, NULL) IS NULL
      AND 0 <= ALL (remind_before) AND 180 >= ALL (remind_before)),
  remind_after integer[] NOT NULL DEFAULT '{7,21}'
    CONSTRAINT setting_remind_after CHECK (cardinality(remind_after) <= 5
      AND array_position(remind_after, NULL) IS NULL
      AND 1 <= ALL (remind_after) AND 365 >= ALL (remind_after)),
  -- How long after their term ends someone keeps what members get.
  grace_days integer NOT NULL DEFAULT 30 CHECK (grace_days BETWEEN 0 AND 365),
  -- Whether a second person approves each application.
  needs_approval boolean NOT NULL DEFAULT false,
  number_prefix text NOT NULL DEFAULT '' CHECK (number_prefix ~ '^[A-Za-z0-9/-]{0,10}$'),
  next_number bigint NOT NULL DEFAULT 1001 CHECK (next_number BETWEEN 1 AND 99999999),
  emails_members boolean NOT NULL DEFAULT true,
  directory text NOT NULL DEFAULT 'members' CHECK (directory IN ('off', 'members', 'anyone')),
  -- Whether members plan and log their professional development here, what it is counted in, and
  -- the month its year starts.
  development boolean NOT NULL DEFAULT true,
  development_unit text NOT NULL DEFAULT '' CHECK (char_length(development_unit) <= 20)
    CONSTRAINT setting_development_unit_text CHECK (development_unit = '' OR development_unit !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  development_month integer NOT NULL DEFAULT 1 CHECK (development_month BETWEEN 1 AND 12),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id)
);
CREATE INDEX setting_created_by ON membership.setting (tenant_id, created_by);
CREATE INDEX setting_updated_by ON membership.setting (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.setting');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
SELECT app.deny_command('membership.setting', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, currency, intro, pay_words, year_kind, year_month, part_year,
              starts_when_paid, pay_days, renew_days, remind_before, remind_after,
              grace_days, needs_approval, number_prefix, next_number, emails_members,
              directory, development, development_unit, development_month, created_by,
              updated_by),
      UPDATE (currency, intro, pay_words, year_kind, year_month, part_year, starts_when_paid,
              pay_days, renew_days, remind_before, remind_after, grace_days,
              needs_approval, number_prefix, next_number, emails_members, directory,
              development, development_unit, development_month, updated_by)
   ON membership.setting TO app_api;
GRANT SELECT ON membership.setting TO app_worker;

-- A kind of membership. A term of no months is for life. A grade that asks for
-- professional development says how much in a year.
CREATE TABLE membership.grade (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80)
    CONSTRAINT grade_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  who text NOT NULL DEFAULT 'person' CHECK (who IN ('person', 'organisation', 'either')),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 300)
    CONSTRAINT grade_summary_text CHECK (summary = '' OR summary !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- Who it is for and what they need, for whoever is choosing.
  criteria text NOT NULL DEFAULT '' CHECK (char_length(criteria) <= 4000)
    CONSTRAINT grade_criteria_text CHECK (criteria = '' OR criteria !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The letters a member may use after their name.
  post_nominals text NOT NULL DEFAULT '' CHECK (char_length(post_nominals) <= 20)
    CONSTRAINT grade_post_nominals_text CHECK (post_nominals = '' OR post_nominals !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  price_minor bigint NOT NULL DEFAULT 0 CHECK (price_minor BETWEEN 0 AND 1000000000),
  joining_minor bigint NOT NULL DEFAULT 0 CHECK (joining_minor BETWEEN 0 AND 1000000000),
  months integer DEFAULT 12 CHECK (months BETWEEN 1 AND 60),
  -- Whether people apply for it on the portal, and the form they answer.
  open boolean NOT NULL DEFAULT false,
  form_id uuid,
  development_target numeric(6, 2) CHECK (development_target > 0),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 100),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, form_id) REFERENCES forms.form (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX grade_created_by ON membership.grade (tenant_id, created_by);
CREATE INDEX grade_updated_by ON membership.grade (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.grade');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.grade
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.grade
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE UNIQUE INDEX grade_name ON membership.grade (tenant_id, lower(name))
  WHERE archived_at IS NULL;
CREATE INDEX grade_form ON membership.grade (tenant_id, form_id)
  WHERE form_id IS NOT NULL;
GRANT SELECT, DELETE,
      INSERT (tenant_id, name, who, summary, criteria, post_nominals, price_minor, joining_minor,
              months, open, form_id, development_target, position, created_by,
              updated_by),
      UPDATE (name, who, summary, criteria, post_nominals, price_minor, joining_minor, months, open,
              form_id, development_target, position, archived_at, updated_by)
   ON membership.grade TO app_api;
GRANT SELECT ON membership.grade TO app_worker;

-- The organisation's own lists.
CREATE TABLE membership.list_item (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list text NOT NULL
    CHECK (list IN ('leaving_reason', 'payment_method', 'write_off_reason', 'activity_kind', 'interest')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT list_item_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 100),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX list_item_created_by ON membership.list_item (tenant_id, created_by);
CREATE INDEX list_item_updated_by ON membership.list_item (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.list_item');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.list_item
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.list_item
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE UNIQUE INDEX list_item_name ON membership.list_item (tenant_id, list, lower(name))
  WHERE archived_at IS NULL;
GRANT SELECT, DELETE,
      INSERT (tenant_id, list, name, position, created_by, updated_by),
      UPDATE (name, position, archived_at, updated_by)
   ON membership.list_item TO app_api;
GRANT SELECT ON membership.list_item TO app_worker;

-- A person or an organisation, from the day they first applied or were added.
-- Their number is given when they are first accepted, and is theirs for good.
CREATE TABLE membership.member (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid,
  organisation_id uuid,
  number text CHECK (number ~ '^[A-Za-z0-9/-]{1,30}$'),
  status text NOT NULL DEFAULT 'applying'
    CHECK (status IN ('applying', 'member', 'lapsed', 'left', 'refused')),
  grade_id uuid NOT NULL,
  joined_on date,
  -- The day someone who had lapsed or left was last accepted again. A term
  -- that ended before it says nothing about where they stand now.
  returned_on date,
  ended_on date,
  leaving_reason_id uuid,
  -- Staff's own note. The member never reads it.
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 4000)
    CONSTRAINT member_note_text CHECK (note = '' OR note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, person_id),
  UNIQUE (tenant_id, organisation_id),
  UNIQUE (tenant_id, number),
  CONSTRAINT member_party CHECK ((person_id IS NULL) <> (organisation_id IS NULL)),
  CONSTRAINT member_joined CHECK (
    status IN ('applying', 'refused', 'left') OR (joined_on IS NOT NULL AND number IS NOT NULL)),
  CONSTRAINT member_ended CHECK ((ended_on IS NOT NULL) = (status IN ('lapsed', 'left'))),
  CONSTRAINT member_days CHECK (ended_on >= joined_on),
  CONSTRAINT member_returned CHECK (returned_on >= joined_on),
  CONSTRAINT member_reason CHECK (leaving_reason_id IS NULL OR status = 'left'),
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, organisation_id) REFERENCES party.organisation (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, grade_id) REFERENCES membership.grade (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, leaving_reason_id) REFERENCES membership.list_item (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX member_created_by ON membership.member (tenant_id, created_by);
CREATE INDEX member_updated_by ON membership.member (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.member');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.member
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.member
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX member_status ON membership.member (tenant_id, status, joined_on, id);
CREATE INDEX member_grade ON membership.member (tenant_id, grade_id, status);
CREATE INDEX member_leaving_reason ON membership.member (tenant_id, leaving_reason_id)
  WHERE leaving_reason_id IS NOT NULL;
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id, organisation_id
  ON membership.member
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id', 'organisation_id');

-- Once a member is erased, no row about them is added, and one that is there
-- changes only to the erased values given as the first argument, as
-- volunteers.keep_erased() does (migration 0410). The row names its member in
-- the column given as the second. A third may name the column that takes its
-- day once, as erasure also ends what was still open. A member the caller
-- cannot see is left to row-level security and the foreign key.
CREATE FUNCTION membership.keep_erased()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erased CONSTANT jsonb := TG_ARGV[0]::jsonb;
  new_row CONSTANT jsonb := pg_catalog.to_jsonb(NEW) - 'updated_at';
  old_row CONSTANT jsonb := pg_catalog.to_jsonb(OLD) - 'updated_at';
  party_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT EXISTS (
       SELECT FROM pg_catalog.jsonb_each(new_row) AS n
        WHERE n.value IS DISTINCT FROM old_row -> n.key
          AND (NOT erased ? n.key OR n.value IS DISTINCT FROM erased -> n.key)
          AND NOT (TG_NARGS > 2 AND n.key = TG_ARGV[2] AND old_row -> n.key = 'null')) THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(m.person_id, m.organisation_id) INTO party_id
    FROM membership.member AS m
   WHERE m.tenant_id = NEW.tenant_id
     AND m.id = (COALESCE(old_row, new_row) ->> TG_ARGV[1])::uuid;
  IF party_id IS NOT NULL AND party.is_erased(NEW.tenant_id, party_id) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER keep_erased BEFORE UPDATE ON membership.member
  FOR EACH ROW EXECUTE FUNCTION membership.keep_erased(
    '{"note": "", "status": "left"}', 'id', 'ended_on');
-- A merge of two records moves what the second member did to the first, then
-- removes the empty row. Nothing else can go: every row that names a member
-- holds on to them.
GRANT SELECT, DELETE,
      INSERT (tenant_id, person_id, organisation_id, number, status, grade_id, joined_on, note,
              created_by, updated_by),
      UPDATE (person_id, organisation_id, number, status, grade_id, joined_on, returned_on,
              ended_on, leaving_reason_id, note, updated_by)
   ON membership.member TO app_api;
GRANT SELECT ON membership.member TO app_worker;
GRANT UPDATE (note, status, ended_on) ON membership.member TO app_worker;

-- The people who look after an organisation's membership: they are written to,
-- and see it on the portal while the shared record says they are a contact of
-- the organisation.
CREATE TABLE membership.contact (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL,
  person_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, member_id, person_id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX contact_created_by ON membership.contact (tenant_id, created_by);
SELECT app.enable_tenant_rls('membership.contact');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.contact
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE INDEX contact_person ON membership.contact (tenant_id, person_id);
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON membership.contact
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, member_id, person_id, created_by),
      UPDATE (member_id, person_id)
   ON membership.contact TO app_api;
GRANT SELECT ON membership.contact TO app_worker;

-- An application to join, or to move to another grade. One is open at a time.
-- decision_words are what the applicant reads with the answer.
CREATE TABLE membership.application (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('join', 'change')),
  grade_id uuid NOT NULL,
  from_grade_id uuid,
  source text NOT NULL CHECK (source IN ('portal', 'staff')),
  message text NOT NULL DEFAULT '' CHECK (char_length(message) <= 2000)
    CONSTRAINT application_message_text CHECK (message = '' OR message !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  response_id uuid,
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'asked', 'accepted', 'refused', 'withdrawn')),
  decision_words text NOT NULL DEFAULT '' CHECK (char_length(decision_words) <= 1000)
    CONSTRAINT application_decision_words_text CHECK (decision_words = '' OR decision_words !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  decided_at timestamptz,
  decided_by uuid,
  approval_request_id uuid,
  definition_key text NOT NULL DEFAULT 'membership.application'
    CONSTRAINT application_approval_key CHECK (definition_key = 'membership.application'),
  step_id text NOT NULL DEFAULT 'approve_member'
    CONSTRAINT application_approval_step CHECK (step_id = 'approve_member'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT application_decided CHECK (
    (decided_at IS NOT NULL) = (status IN ('accepted', 'refused', 'withdrawn'))),
  CONSTRAINT application_asked CHECK (status <> 'asked' OR approval_request_id IS NOT NULL),
  CONSTRAINT application_from CHECK ((from_grade_id IS NOT NULL) = (kind = 'change')),
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, grade_id) REFERENCES membership.grade (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, from_grade_id) REFERENCES membership.grade (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, response_id) REFERENCES forms.response (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  UNIQUE (tenant_id, approval_request_id),
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT
);
CREATE INDEX application_created_by ON membership.application (tenant_id, created_by);
CREATE INDEX application_updated_by ON membership.application (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.application');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.application
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.application
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE UNIQUE INDEX application_one_open ON membership.application (tenant_id, member_id)
  WHERE status IN ('waiting', 'asked');
CREATE UNIQUE INDEX application_response ON membership.application (tenant_id, response_id)
  WHERE response_id IS NOT NULL;
CREATE INDEX application_member ON membership.application (tenant_id, member_id, created_at);
CREATE INDEX application_status ON membership.application (tenant_id, status, created_at, id);
CREATE INDEX application_grade ON membership.application (tenant_id, grade_id);
CREATE INDEX application_from_grade ON membership.application (tenant_id, from_grade_id)
  WHERE from_grade_id IS NOT NULL;
CREATE INDEX application_decided_by ON membership.application (tenant_id, decided_by)
  WHERE decided_by IS NOT NULL;
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON membership.application
  FOR EACH ROW EXECUTE FUNCTION membership.keep_erased(
    '{"message": "", "response_id": null, "decision_words": "", "status": "withdrawn"}', 'member_id', 'decided_at');
SELECT app.deny_command('membership.application', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, member_id, kind, grade_id, from_grade_id, source, message, response_id,
              status, decided_at, decided_by, created_by, updated_by),
      UPDATE (member_id, status, decision_words, decided_at, decided_by, approval_request_id,
              updated_by)
   ON membership.application TO app_api;
GRANT SELECT ON membership.application TO app_worker;
GRANT UPDATE (message, response_id, decision_words, status, decided_at) ON membership.application TO app_worker;
