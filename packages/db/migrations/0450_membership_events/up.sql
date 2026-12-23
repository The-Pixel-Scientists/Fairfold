-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0450, up: events for members, and their professional development
-- (ADR 0078).
--
-- An event and who came to it are the shared rows Communications keeps
-- (migration 0285), so a person's events are in one place whoever ran them.
-- membership.event says what members pay and when they may book, and
-- membership.booking who booked and for whom.
--
-- A member plans a year's development, logs what they did and keeps their
-- evidence with it. A review asks for the records of a sample drawn by the
-- same method as Grants' audits (migration 0282), so anyone can draw it
-- again. People decide what a record shows.

-- What members need to know to book an event. Times are on the organisation's
-- own clocks. A grade with no price of its own pays price_minor.
CREATE TABLE membership.event (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  starts_time text CHECK (starts_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ends_time text CHECK (ends_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  open boolean NOT NULL DEFAULT false,
  closes_on date,
  price_minor bigint NOT NULL DEFAULT 0 CHECK (price_minor BETWEEN 0 AND 100000000),
  -- What someone with a place reads, such as how to join a call.
  joining_words text NOT NULL DEFAULT '' CHECK (char_length(joining_words) <= 2000)
    CONSTRAINT event_joining_words_text CHECK (joining_words = '' OR joining_words !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, event_id),
  FOREIGN KEY (tenant_id, event_id) REFERENCES engage.event (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX event_created_by ON membership.event (tenant_id, created_by);
CREATE INDEX event_updated_by ON membership.event (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.event');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.event
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.event
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, event_id, starts_time, ends_time, open, closes_on, price_minor,
              joining_words, created_by, updated_by),
      UPDATE (starts_time, ends_time, open, closes_on, price_minor, joining_words, updated_by)
   ON membership.event TO app_api;
GRANT SELECT ON membership.event TO app_worker;

CREATE TABLE membership.event_price (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  grade_id uuid NOT NULL,
  price_minor bigint NOT NULL CHECK (price_minor BETWEEN 0 AND 100000000),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, event_id, grade_id),
  FOREIGN KEY (tenant_id, event_id) REFERENCES membership.event (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, grade_id) REFERENCES membership.grade (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX event_price_created_by ON membership.event_price (tenant_id, created_by);
SELECT app.enable_tenant_rls('membership.event_price');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.event_price
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE INDEX event_price_grade ON membership.event_price (tenant_id, grade_id);
GRANT SELECT, DELETE,
      INSERT (tenant_id, event_id, grade_id, price_minor, created_by)
   ON membership.event_price TO app_api;
GRANT SELECT ON membership.event_price TO app_worker;
-- Saving an event writes its prices afresh, so a price never changes in place.
CREATE POLICY deny_update ON membership.event_price AS RESTRICTIVE FOR UPDATE
  TO app_api, app_worker, app_queue, app_auth USING (false);

-- A place someone booked. Whether they came is on their row among the event's
-- people, which is null once Communications has removed it.
CREATE TABLE membership.booking (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  member_id uuid NOT NULL,
  person_id uuid NOT NULL,
  attendee_id uuid,
  status text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
  source text NOT NULL CHECK (source IN ('portal', 'staff')),
  charge_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, event_id, person_id),
  FOREIGN KEY (tenant_id, event_id) REFERENCES membership.event (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, attendee_id) REFERENCES engage.event_attendee (tenant_id, id)
    ON DELETE SET NULL (attendee_id),
  FOREIGN KEY (tenant_id, charge_id) REFERENCES membership.charge (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX booking_created_by ON membership.booking (tenant_id, created_by);
CREATE INDEX booking_updated_by ON membership.booking (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.booking');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.booking
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.booking
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX booking_member ON membership.booking (tenant_id, member_id, created_at);
CREATE INDEX booking_person ON membership.booking (tenant_id, person_id);
CREATE INDEX booking_attendee ON membership.booking (tenant_id, attendee_id)
  WHERE attendee_id IS NOT NULL;
CREATE INDEX booking_charge ON membership.booking (tenant_id, charge_id)
  WHERE charge_id IS NOT NULL;
-- Whoever is coming may be an organisation's contact, with an erasure of their own.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON membership.booking
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON membership.booking
  FOR EACH ROW EXECUTE FUNCTION membership.keep_erased(
    '{"status": "cancelled", "attendee_id": null}', 'member_id');
SELECT app.deny_command('membership.booking', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, event_id, member_id, person_id, attendee_id, source, charge_id, created_by,
              updated_by),
      UPDATE (member_id, person_id, attendee_id, status, source, charge_id, updated_by)
   ON membership.booking TO app_api;
GRANT SELECT ON membership.booking TO app_worker;
GRANT UPDATE (status) ON membership.booking TO app_worker;

-- What a member means to learn in one year, and how they say it went.
CREATE TABLE membership.plan (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  aims text NOT NULL DEFAULT '' CHECK (char_length(aims) <= 4000)
    CONSTRAINT plan_aims_text CHECK (aims = '' OR aims !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  looking_back text NOT NULL DEFAULT '' CHECK (char_length(looking_back) <= 4000)
    CONSTRAINT plan_looking_back_text CHECK (looking_back = '' OR looking_back !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, member_id, starts_on),
  CONSTRAINT plan_days CHECK (ends_on > starts_on),
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX plan_created_by ON membership.plan (tenant_id, created_by);
CREATE INDEX plan_updated_by ON membership.plan (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.plan');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.plan
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.plan
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX plan_starts_on ON membership.plan (tenant_id, starts_on);
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON membership.plan
  FOR EACH ROW EXECUTE FUNCTION membership.keep_erased(
    '{"aims": "", "looking_back": ""}', 'member_id');
SELECT app.deny_command('membership.plan', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, member_id, starts_on, ends_on, aims, created_by, updated_by),
      UPDATE (member_id, aims, looking_back, updated_by)
   ON membership.plan TO app_api;
GRANT SELECT ON membership.plan TO app_worker;
GRANT UPDATE (aims, looking_back) ON membership.plan TO app_worker;

CREATE TABLE membership.goal (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  words text NOT NULL DEFAULT '' CHECK (char_length(words) <= 300)
    CONSTRAINT goal_words_text CHECK (words = '' OR words !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- How they mean to do it.
  how text NOT NULL DEFAULT '' CHECK (char_length(how) <= 1000)
    CONSTRAINT goal_how_text CHECK (how = '' OR how !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  due_on date,
  done_on date,
  came_of_it text NOT NULL DEFAULT '' CHECK (char_length(came_of_it) <= 1000)
    CONSTRAINT goal_came_of_it_text CHECK (came_of_it = '' OR came_of_it !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, plan_id) REFERENCES membership.plan (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX goal_created_by ON membership.goal (tenant_id, created_by);
CREATE INDEX goal_updated_by ON membership.goal (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.goal');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.goal
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.goal
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX goal_plan ON membership.goal (tenant_id, plan_id);
CREATE INDEX goal_member ON membership.goal (tenant_id, member_id);
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON membership.goal
  FOR EACH ROW EXECUTE FUNCTION membership.keep_erased(
    '{"words": "", "how": "", "came_of_it": ""}', 'member_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, member_id, plan_id, words, how, due_on, created_by, updated_by),
      UPDATE (member_id, plan_id, words, how, due_on, done_on, came_of_it, updated_by)
   ON membership.goal TO app_api;
GRANT SELECT ON membership.goal TO app_worker;
GRANT UPDATE (words, how, came_of_it) ON membership.goal TO app_worker;

CREATE TABLE membership.activity (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL,
  done_on date NOT NULL,
  kind_id uuid NOT NULL,
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 200)
    CONSTRAINT activity_title_text CHECK (title = '' OR title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  amount numeric(6, 2) NOT NULL CHECK (amount > 0),
  -- What they learned and will do with it.
  learned text NOT NULL DEFAULT '' CHECK (char_length(learned) <= 4000)
    CONSTRAINT activity_learned_text CHECK (learned = '' OR learned !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  goal_id uuid,
  -- The event it came from, where Fairfold offered to log it.
  booking_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, booking_id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, kind_id) REFERENCES membership.list_item (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, goal_id) REFERENCES membership.goal (tenant_id, id)
    ON DELETE SET NULL (goal_id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES membership.booking (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX activity_created_by ON membership.activity (tenant_id, created_by);
CREATE INDEX activity_updated_by ON membership.activity (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.activity');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.activity
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.activity
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX activity_member ON membership.activity (tenant_id, member_id, done_on);
CREATE INDEX activity_done_on ON membership.activity (tenant_id, done_on);
CREATE INDEX activity_kind ON membership.activity (tenant_id, kind_id);
CREATE INDEX activity_goal ON membership.activity (tenant_id, goal_id)
  WHERE goal_id IS NOT NULL;
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON membership.activity
  FOR EACH ROW EXECUTE FUNCTION membership.keep_erased(
    '{"title": "", "learned": "", "goal_id": null}', 'member_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, member_id, done_on, kind_id, title, amount, learned, goal_id, booking_id,
              created_by, updated_by),
      UPDATE (member_id, done_on, kind_id, title, amount, learned, goal_id, updated_by)
   ON membership.activity TO app_api;
GRANT SELECT ON membership.activity TO app_worker;
GRANT UPDATE (title, learned) ON membership.activity TO app_worker;

-- A file kept as evidence of an activity, one link each: removing the link
-- releases the file for the sweep to delete (ADR 0030, ADR 0047).
CREATE TABLE membership.evidence (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  file_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, file_id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, activity_id) REFERENCES membership.activity (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX evidence_created_by ON membership.evidence (tenant_id, created_by);
SELECT app.enable_tenant_rls('membership.evidence');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.evidence
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE INDEX evidence_activity ON membership.evidence (tenant_id, activity_id);
CREATE INDEX evidence_member ON membership.evidence (tenant_id, member_id);
CREATE FUNCTION membership.keep_evidence()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM app.link_file(NEW.file_id);
  ELSE
    PERFORM app.release_file(OLD.file_id);
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER keep_evidence AFTER INSERT OR DELETE ON membership.evidence
  FOR EACH ROW EXECUTE FUNCTION membership.keep_evidence();
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON membership.evidence
  FOR EACH ROW EXECUTE FUNCTION membership.keep_erased(
    '{}', 'member_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, member_id, activity_id, file_id, created_by),
      UPDATE (member_id)
   ON membership.evidence TO app_api;
GRANT SELECT ON membership.evidence TO app_worker;

-- One check of a sample of members' development for one year. grade_ids is
-- empty for every grade that asks for it.
CREATE TABLE membership.review (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120)
    CONSTRAINT review_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  grade_ids uuid[] NOT NULL DEFAULT '{}'
    CONSTRAINT review_grade_ids CHECK (cardinality(grade_ids) <= 100 AND array_position(grade_ids, NULL) IS NULL),
  -- Members sampled in this many years before are left out of the draw.
  skip_years integer NOT NULL DEFAULT 0 CHECK (skip_years BETWEEN 0 AND 10),
  method text NOT NULL CHECK (method IN ('sha256_rank_v1')),
  seed text NOT NULL CHECK (seed ~ '^[A-Za-z0-9_-]{1,64}$'),
  requested integer NOT NULL CHECK (requested BETWEEN 1 AND 1000),
  population integer NOT NULL CHECK (population >= 0),
  -- What the members sampled are asked for.
  words text NOT NULL DEFAULT '' CHECK (char_length(words) <= 2000)
    CONSTRAINT review_words_text CHECK (words = '' OR words !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  reply_by date NOT NULL,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT review_days CHECK (ends_on > starts_on)
);
CREATE INDEX review_created_by ON membership.review (tenant_id, created_by);
CREATE INDEX review_updated_by ON membership.review (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.review');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.review
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.review
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX review_starts_on ON membership.review (tenant_id, starts_on);
SELECT app.deny_command('membership.review', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, title, starts_on, ends_on, grade_ids, skip_years, method, seed, requested,
              population, words, reply_by, created_by, updated_by),
      UPDATE (title, words, reply_by, closed_at, updated_by)
   ON membership.review TO app_api;
GRANT SELECT ON membership.review TO app_worker;

-- One member a review drew, and what a person decided about their record.
-- answer is what the member reads.
CREATE TABLE membership.review_member (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL,
  member_id uuid NOT NULL,
  rank integer NOT NULL CHECK (rank BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'asked'
    CHECK (status IN ('asked', 'sent', 'returned', 'met', 'not_met', 'excused')),
  sent_at timestamptz,
  answer text NOT NULL DEFAULT '' CHECK (char_length(answer) <= 1000)
    CONSTRAINT review_member_answer_text CHECK (answer = '' OR answer !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000)
    CONSTRAINT review_member_note_text CHECK (note = '' OR note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  decided_at timestamptz,
  decided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, review_id, member_id),
  CONSTRAINT review_member_decided CHECK (
    (decided_at IS NOT NULL) = (status IN ('met', 'not_met', 'excused'))
    AND (decided_at IS NULL) = (decided_by IS NULL)),
  FOREIGN KEY (tenant_id, review_id) REFERENCES membership.review (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX review_member_created_by ON membership.review_member (tenant_id, created_by);
CREATE INDEX review_member_updated_by ON membership.review_member (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.review_member');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.review_member
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.review_member
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX review_member_member ON membership.review_member (tenant_id, member_id);
CREATE INDEX review_member_status ON membership.review_member (tenant_id, status);
CREATE INDEX review_member_decided_by ON membership.review_member (tenant_id, decided_by)
  WHERE decided_by IS NOT NULL;
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON membership.review_member
  FOR EACH ROW EXECUTE FUNCTION membership.keep_erased(
    '{"answer": "", "note": ""}', 'member_id');
SELECT app.deny_command('membership.review_member', 'DELETE');
GRANT SELECT,
      INSERT (tenant_id, review_id, member_id, rank, created_by, updated_by),
      UPDATE (member_id, status, sent_at, answer, note, decided_at, decided_by, updated_by)
   ON membership.review_member TO app_api;
GRANT SELECT ON membership.review_member TO app_worker;
GRANT UPDATE (answer, note) ON membership.review_member TO app_worker;
