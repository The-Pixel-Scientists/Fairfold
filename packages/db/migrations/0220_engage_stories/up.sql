-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0220, up: stories about funded work, published only with the
-- consent of the people in them (issue #124).
--
-- A story is staff's words about work the funder supports. Each person in
-- it gives consent, recorded against the story with the date and how it
-- was given. The server publishes a story only while every person named
-- against it has consent that holds. Withdrawing a person's consent takes a
-- published story down at once, and the story keeps the reason. A story
-- that was taken down stays down: its words are the record of what was
-- published, and a new story is written to publish again.
--
-- A story's title and words are personal: they are about people. The
-- consent rows hold ids, dates and codes, and name their person in
-- person_id, so subject access finds them and a merge moves them. Both
-- tables are tenant tables under app.enable_tenant_rls(), with column
-- grants.

CREATE TABLE engage.story (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT story_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) BETWEEN 0 AND 20000)
    CONSTRAINT story_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published', 'withdrawn')),
  published_at timestamptz,
  published_by uuid,
  withdrawn_at timestamptz,
  withdrawn_by uuid,
  withdrawal_reason text
    CHECK (withdrawal_reason IN ('consent_withdrawn', 'person_gone', 'staff_decision')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT story_published CHECK (
    (state = 'draft') = (published_at IS NULL) AND (published_at IS NULL) = (published_by IS NULL)),
  CONSTRAINT story_withdrawn CHECK (
    (state = 'withdrawn') = (withdrawn_at IS NOT NULL)
    AND (withdrawn_at IS NULL) = (withdrawal_reason IS NULL)),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, published_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, withdrawn_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX story_newest ON engage.story (tenant_id, created_at DESC, id);

-- A story moves one way: draft, published, withdrawn. Once published its
-- words never change, so what went out stays on record; the times come
-- from the database. Only a draft is removed.
CREATE FUNCTION engage.check_story_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.state <> 'draft' AND (NEW.title, NEW.body) IS DISTINCT FROM (OLD.title, OLD.body) THEN
    RAISE EXCEPTION 'A story that has been published never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state THEN
    IF NOT ((OLD.state = 'draft' AND NEW.state = 'published')
            OR (OLD.state = 'published' AND NEW.state = 'withdrawn')) THEN
      RAISE EXCEPTION 'A story cannot move from % to %.', OLD.state, NEW.state
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NEW.state = 'published' THEN
      NEW.published_at := pg_catalog.now();
    ELSE
      NEW.withdrawn_at := pg_catalog.now();
    END IF;
  ELSE
    NEW.published_at := OLD.published_at;
    NEW.withdrawn_at := OLD.withdrawn_at;
  END IF;
  RETURN NEW;
END
$function$;

CREATE FUNCTION engage.keep_published_story()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.state <> 'draft' THEN
    RAISE EXCEPTION 'A story that has been published is never removed.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN OLD;
END
$function$;

SELECT app.enable_tenant_rls('engage.story');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.story
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON engage.story
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER check_story_change BEFORE UPDATE ON engage.story
  FOR EACH ROW EXECUTE FUNCTION engage.check_story_change();
CREATE TRIGGER keep_published_story BEFORE DELETE ON engage.story
  FOR EACH ROW EXECUTE FUNCTION engage.keep_published_story();
GRANT SELECT, DELETE,
      INSERT (tenant_id, title, body, created_by, updated_by),
      UPDATE (title, body, state, published_by, withdrawn_by, withdrawal_reason, updated_by)
   ON engage.story TO app_api;
GRANT SELECT ON engage.story TO app_worker;

-- One person's consent to appear in a story: when and how it was given
-- and, once withdrawn, when and why. A person appears once in a story.
-- Removing a consent is for a draft's entry made in error; otherwise it is
-- withdrawn.
CREATE TABLE engage.story_consent (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id uuid NOT NULL,
  person_id uuid NOT NULL,
  given_on date NOT NULL,
  given_how text NOT NULL
    CHECK (given_how IN ('in_writing', 'by_email', 'online_form', 'verbally')),
  withdrawn_on date,
  withdrawal_reason text
    CHECK (withdrawal_reason IN ('person_asked', 'no_longer_accurate', 'recorded_in_error')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, story_id, person_id),
  CONSTRAINT story_consent_withdrawn
    CHECK ((withdrawn_on IS NULL) = (withdrawal_reason IS NULL) AND withdrawn_on >= given_on),
  FOREIGN KEY (tenant_id, story_id) REFERENCES engage.story (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX story_consent_person ON engage.story_consent (tenant_id, person_id);
SELECT app.enable_tenant_rls('engage.story_consent');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.story_consent
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON engage.story_consent
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON engage.story_consent
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, story_id, person_id, given_on, given_how, created_by, updated_by),
      UPDATE (person_id, withdrawn_on, withdrawal_reason, updated_by)
   ON engage.story_consent TO app_api;
GRANT SELECT ON engage.story_consent TO app_worker;
