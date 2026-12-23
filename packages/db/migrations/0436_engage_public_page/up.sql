-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0436, up: a public page of what the funder funds, and pictures
-- in stories (#400, ADR 0071).
--
-- - engage.public_page: one row for a tenant that has set its page up: the
--   words, what it shows, and whether it is published. No row, or an
--   unpublished one, shows the public nothing.
-- - engage.unlisted_award: a released award staff keep off the page, and why.
-- - engage.story_picture and story_picture_person: a story's pictures, each
--   with the words that say what it shows, the right to use it, and the
--   consents of the people who can be recognised in it.
-- - engage.public_funding(), public_stories() and public_story_picture():
--   the three approved reads behind the page (ADR 0035's rules). Each
--   resolves the tenant from the slug inside itself, and its owner reads only
--   the columns below: released awards, published stories, clean files.
-- - engage.erase_subject(): the approved erasure of the stories a person is
--   in (ADR 0027).

CREATE TABLE engage.public_page (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  heading text NOT NULL CHECK (char_length(heading) BETWEEN 1 AND 100),
  introduction text NOT NULL DEFAULT '' CHECK (char_length(introduction) <= 2000),
  show_stories boolean NOT NULL,
  show_awards boolean NOT NULL,
  show_amounts boolean NOT NULL,
  -- Awards to people, which the page never names.
  include_individuals boolean NOT NULL,
  -- Awards released before this day are left out. Null shows every one.
  awards_from date,
  published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT public_page_once UNIQUE (tenant_id),
  CONSTRAINT public_page_shows_something CHECK (NOT published OR show_stories OR show_awards),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('engage.public_page');
SELECT app.deny_command('engage.public_page', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.public_page
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON engage.public_page
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, heading, introduction, show_stories, show_awards, show_amounts,
              include_individuals, awards_from, published, updated_by),
      UPDATE (heading, introduction, show_stories, show_awards, show_amounts,
              include_individuals, awards_from, published, updated_by)
   ON engage.public_page TO app_api;

-- An award kept off the page. Removing the row lists it again.
CREATE TABLE engage.unlisted_award (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT unlisted_award_once UNIQUE (tenant_id, application_id),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('engage.unlisted_award');
SELECT app.deny_command('engage.unlisted_award', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.unlisted_award
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, DELETE, INSERT (tenant_id, application_id, reason, created_by)
   ON engage.unlisted_award TO app_api;

-- Whether the person agreed to their picture being used, which is asked and
-- recorded apart from agreeing to the words.
ALTER TABLE engage.story_consent
  ADD COLUMN covers_pictures boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT story_consent_of_story UNIQUE (tenant_id, story_id, id);
GRANT INSERT (covers_pictures) ON engage.story_consent TO app_api;

-- A picture in a story. The words that say what it shows are required. Its
-- file goes when the story comes down, and the row stays as the record of
-- what was published.
CREATE TABLE engage.story_picture (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id uuid NOT NULL,
  file_id uuid,
  alt_text text NOT NULL CHECK (char_length(alt_text) BETWEEN 1 AND 300),
  caption text CHECK (char_length(caption) BETWEEN 1 AND 300),
  credit text CHECK (char_length(credit) BETWEEN 1 AND 150),
  -- Why the funder may use it: its own picture, the owner said yes, or an open licence.
  usage_right text NOT NULL CHECK (usage_right IN ('own', 'permission', 'licence')),
  -- Whether anyone can be recognised in it. If so, each of them is in story_picture_person.
  shows_people boolean NOT NULL,
  removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, story_id, id),
  CONSTRAINT story_picture_removed CHECK ((file_id IS NULL) = (removed_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, story_id) REFERENCES engage.story (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX story_picture_story ON engage.story_picture (tenant_id, story_id, created_at, id);

-- Who can be recognised in a picture, by their consent. A consent stays while a
-- picture names it, or the picture would go on showing them with nothing to
-- say so. NO ACTION, not RESTRICT, and the key to the story: a draft that is
-- removed takes these rows first, and then its consents.
CREATE TABLE engage.story_picture_person (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id uuid NOT NULL,
  picture_id uuid NOT NULL,
  consent_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT story_picture_person_once UNIQUE (tenant_id, picture_id, consent_id),
  FOREIGN KEY (tenant_id, story_id) REFERENCES engage.story (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, story_id, picture_id)
    REFERENCES engage.story_picture (tenant_id, story_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, story_id, consent_id)
    REFERENCES engage.story_consent (tenant_id, story_id, id) ON DELETE NO ACTION
);
CREATE INDEX story_picture_person_consent
  ON engage.story_picture_person (tenant_id, consent_id);

-- Pictures are added and changed while the story is a draft. Taking a
-- picture away, which deletes its file, is allowed at any time.
CREATE FUNCTION engage.check_story_picture()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  this engage.story_picture;
  story_state text;
BEGIN
  IF TG_OP = 'DELETE' THEN this := OLD; ELSE this := NEW; END IF;
  IF this.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'A picture belongs to the tenant it is added in.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.file_id IS NOT NULL AND NEW.file_id IS NULL THEN
      NEW.removed_at := pg_catalog.now();
      RETURN NEW;
    END IF;
    IF (NEW.file_id, NEW.removed_at, NEW.story_id)
       IS DISTINCT FROM (OLD.file_id, OLD.removed_at, OLD.story_id) THEN
      RAISE EXCEPTION 'A picture keeps its file until it is taken away.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
  END IF;
  SELECT s.state INTO story_state FROM engage.story s
   WHERE s.tenant_id = this.tenant_id AND s.id = this.story_id
   FOR SHARE;
  -- A draft that is removed takes its pictures with it, and is already gone here.
  IF TG_OP = 'DELETE' AND story_state IS NULL THEN RETURN OLD; END IF;
  IF story_state <> 'draft' AND NOT (TG_OP = 'UPDATE' AND NEW.file_id IS NULL
                                     AND current_user = 'owner_engage_erase_subject') THEN
    RAISE EXCEPTION 'Pictures are added and changed only while a story is a draft.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN this;
END
$function$;

-- A picture's file is linked while the picture names it (ADR 0030).
CREATE FUNCTION engage.link_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  was uuid;
  now_is uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN was := OLD.file_id; END IF;
  IF TG_OP <> 'DELETE' THEN now_is := NEW.file_id; END IF;
  IF was IS NOT DISTINCT FROM now_is THEN RETURN NULL; END IF;
  IF was IS NOT NULL THEN PERFORM app.release_file(was); END IF;
  IF now_is IS NOT NULL THEN PERFORM app.link_file(now_is); END IF;
  RETURN NULL;
END
$function$;

SELECT app.enable_tenant_rls('engage.story_picture');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.story_picture
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON engage.story_picture
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER check_story_picture BEFORE INSERT OR UPDATE OR DELETE ON engage.story_picture
  FOR EACH ROW EXECUTE FUNCTION engage.check_story_picture();
CREATE TRIGGER link_file AFTER INSERT OR UPDATE OR DELETE ON engage.story_picture
  FOR EACH ROW EXECUTE FUNCTION engage.link_file();
GRANT SELECT, DELETE,
      INSERT (tenant_id, story_id, file_id, alt_text, caption, credit, usage_right, shows_people,
              created_by, updated_by),
      UPDATE (file_id, alt_text, caption, credit, usage_right, shows_people, updated_by)
   ON engage.story_picture TO app_api;

SELECT app.enable_tenant_rls('engage.story_picture_person');
SELECT app.deny_command('engage.story_picture_person', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.story_picture_person
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, DELETE, INSERT (tenant_id, story_id, picture_id, consent_id)
   ON engage.story_picture_person TO app_api;
-- The worker writes a person's subject access file, which says what each picture of them shows.
GRANT SELECT ON engage.story_picture, engage.story_picture_person TO app_worker;

-- As migration 0220, with two additions: a story is published only while
-- everyone who can be recognised in its pictures agreed to that, and the
-- approved erasure may clear the words.
CREATE OR REPLACE FUNCTION engage.check_story_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.state <> 'draft' AND (NEW.title, NEW.body) IS DISTINCT FROM (OLD.title, OLD.body)
     AND current_user <> 'owner_engage_erase_subject' THEN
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
      PERFORM FROM engage.story_picture p
        LEFT JOIN engage.story_picture_person w
          ON w.tenant_id = p.tenant_id AND w.picture_id = p.id
        LEFT JOIN engage.story_consent c ON c.tenant_id = w.tenant_id AND c.id = w.consent_id
       WHERE p.tenant_id = NEW.tenant_id AND p.story_id = NEW.id AND p.shows_people
         AND (c.id IS NULL OR NOT c.covers_pictures OR c.withdrawn_on IS NOT NULL);
      IF FOUND THEN
        RAISE EXCEPTION 'A picture shows someone who has not agreed to their picture being used.'
          USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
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

-- A story that comes down takes its pictures' files with it, whoever or
-- whatever takes it down.
CREATE FUNCTION engage.drop_story_pictures()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  UPDATE engage.story_picture p SET file_id = NULL, updated_by = NEW.updated_by
   WHERE p.tenant_id = NEW.tenant_id AND p.story_id = NEW.id AND p.file_id IS NOT NULL;
  RETURN NULL;
END
$function$;
CREATE TRIGGER drop_story_pictures AFTER UPDATE ON engage.story
  FOR EACH ROW WHEN (OLD.state = 'published' AND NEW.state = 'withdrawn')
  EXECUTE FUNCTION engage.drop_story_pictures();

-- The page: its words, the awards a filter finds, and the figures. An award
-- is a decision to accept that has been released, whose offer was not taken
-- back, that staff have not kept off the page. An organisation is named; a
-- person never is. A tenant that has not published a page answers 'off'.
CREATE FUNCTION engage.public_funding(slug text, programme_id uuid, year integer, search text,
                                      skip integer, OUT code text, OUT page jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH funder AS (
    SELECT t.id AS tenant_id, t.name, t.timezone, t.fiscal_year_start_month AS starts,
           p.heading, p.introduction, p.show_stories, p.show_amounts, p.include_individuals,
           p.awards_from, COALESCE(p.published, false) AS published,
           COALESCE(p.show_awards, false) AND EXISTS (
             SELECT FROM app.tenant_module AS g
              WHERE g.tenant_id = t.id AND g.module = 'grants' AND g.enabled) AS show_awards
      FROM app.tenant AS t
      JOIN app.tenant_module AS m ON m.tenant_id = t.id AND m.module = 'engage' AND m.enabled
      LEFT JOIN engage.public_page AS p ON p.tenant_id = t.id
     WHERE t.slug = public_funding.slug AND t.status = 'active'),
  released AS (
    SELECT f.tenant_id, f.starts, f.show_amounts, f.awards_from, d.id, d.amount_minor, d.currency,
           a.organisation_id, a.applicant_kind, o.name AS recipient,
           p.id AS programme_id, p.title AS programme, r.title AS round,
           (d.released_at AT TIME ZONE f.timezone)::date AS awarded_on
      FROM funder AS f
      JOIN grants.decision AS d ON d.tenant_id = f.tenant_id
      JOIN grants.application AS a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
      JOIN grants.round AS r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
      JOIN grants.programme AS p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
      LEFT JOIN party.party AS q
        ON q.tenant_id = a.tenant_id AND q.id = a.organisation_id AND q.status <> 'erased'
      LEFT JOIN party.organisation AS o ON o.tenant_id = q.tenant_id AND o.id = q.id
     WHERE f.published AND f.show_awards
       AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
       AND CASE a.applicant_kind WHEN 'individual' THEN f.include_individuals
                                 ELSE o.id IS NOT NULL END
       AND NOT EXISTS (SELECT FROM engage.unlisted_award AS u
                        WHERE u.tenant_id = a.tenant_id AND u.application_id = a.id)
       AND 'offer_withdrawn' IS DISTINCT FROM (
             SELECT s.status FROM grants.grant_status AS s
              WHERE s.tenant_id = a.tenant_id AND s.application_id = a.id
              ORDER BY s.effective_on DESC, s.created_at DESC, s.id DESC LIMIT 1)),
  award AS (
    SELECT r.*,
           EXTRACT(year FROM r.awarded_on
                   - pg_catalog.make_interval(months => r.starts - 1))::integer AS year
      FROM released AS r
     WHERE r.awards_from IS NULL OR r.awarded_on >= r.awards_from),
  found AS (
    SELECT a.* FROM award AS a
     WHERE (public_funding.programme_id IS NULL OR a.programme_id = public_funding.programme_id)
       AND (public_funding.year IS NULL OR a.year = public_funding.year)
       AND (public_funding.search IS NULL
            OR (a.applicant_kind <> 'individual'
                AND pg_catalog.strpos(pg_catalog.lower(a.recipient),
                                      pg_catalog.lower(public_funding.search)) > 0))),
  shown AS (
    SELECT * FROM found ORDER BY awarded_on DESC, id
     LIMIT 20 OFFSET GREATEST(COALESCE(public_funding.skip, 0), 0))
  SELECT CASE WHEN f.tenant_id IS NULL THEN 'not_found' WHEN f.published THEN 'ok' ELSE 'off' END,
         CASE WHEN f.published THEN pg_catalog.jsonb_build_object(
           'funder', f.name, 'heading', f.heading, 'introduction', f.introduction,
           'showsStories', f.show_stories, 'showsAwards', f.show_awards,
           'showsAmounts', f.show_amounts, 'yearStartMonth', f.starts,
           'found', (SELECT pg_catalog.count(*) FROM found),
           'recipients', (SELECT pg_catalog.count(DISTINCT organisation_id) FROM found),
           'amounts', CASE WHEN f.show_amounts THEN (
             SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'currency', s.currency, 'amountMinor', s.amount)
                               ORDER BY s.amount DESC, s.currency), '[]')
               FROM (SELECT currency, pg_catalog.sum(amount_minor)::bigint AS amount
                       FROM found WHERE currency IS NOT NULL GROUP BY currency) AS s)
             ELSE '[]' END,
           'programmes', (
             SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'id', s.programme_id, 'title', s.programme, 'awards', s.awards)
                               ORDER BY s.programme, s.programme_id), '[]')
               FROM (SELECT programme_id, programme, pg_catalog.count(*) AS awards
                       FROM award GROUP BY programme_id, programme) AS s),
           'years', (
             SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'year', s.year, 'awards', s.awards) ORDER BY s.year DESC), '[]')
               FROM (SELECT year, pg_catalog.count(*) AS awards FROM award GROUP BY year) AS s),
           'awards', (
             SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'recipient', CASE WHEN s.applicant_kind <> 'individual'
                                                 THEN s.recipient END,
                               'programme', s.programme, 'round', s.round,
                               'awardedOn', s.awarded_on,
                               'amountMinor', CASE WHEN f.show_amounts THEN s.amount_minor END,
                               'currency', CASE WHEN f.show_amounts THEN s.currency END)
                               ORDER BY s.awarded_on DESC, s.id), '[]')
               FROM shown AS s)) END
    FROM (SELECT) AS one
    LEFT JOIN funder AS f ON true;
END;

-- The published stories, newest first, or one of them. A story is here only
-- while everyone in it has consent that holds and is still on record, and a
-- picture only while its file is clean and everyone recognisable agreed.
CREATE FUNCTION engage.public_stories(slug text, story_id uuid, skip integer,
                                      OUT code text, OUT page jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH funder AS (
    SELECT t.id AS tenant_id, p.heading
      FROM app.tenant AS t
      JOIN app.tenant_module AS m ON m.tenant_id = t.id AND m.module = 'engage' AND m.enabled
      JOIN engage.public_page AS p ON p.tenant_id = t.id AND p.published AND p.show_stories
     WHERE t.slug = public_stories.slug AND t.status = 'active'),
  live AS (
    SELECT s.tenant_id, s.id, s.title, s.body, s.published_at
      FROM funder AS f
      JOIN engage.story AS s ON s.tenant_id = f.tenant_id AND s.state = 'published'
     WHERE (public_stories.story_id IS NULL OR s.id = public_stories.story_id)
       AND EXISTS (SELECT FROM engage.story_consent AS c
                    WHERE c.tenant_id = s.tenant_id AND c.story_id = s.id)
       AND NOT EXISTS (
         SELECT FROM engage.story_consent AS c
           LEFT JOIN party.party AS q ON q.tenant_id = c.tenant_id AND q.id = c.person_id
          WHERE c.tenant_id = s.tenant_id AND c.story_id = s.id
            AND (c.withdrawn_on IS NOT NULL OR q.id IS NULL
                 OR q.status NOT IN ('active', 'archived')))),
  shown AS (
    SELECT * FROM live ORDER BY published_at DESC, id
     LIMIT 12 OFFSET GREATEST(COALESCE(public_stories.skip, 0), 0))
  SELECT CASE WHEN f.tenant_id IS NULL THEN 'not_found' ELSE 'ok' END,
         CASE WHEN f.tenant_id IS NOT NULL THEN pg_catalog.jsonb_build_object(
           'heading', f.heading,
           'found', (SELECT pg_catalog.count(*) FROM live),
           'stories', (
             SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'id', s.id, 'title', s.title, 'body', s.body,
                               'publishedAt', s.published_at,
                               'pictures', (
                                 SELECT COALESCE(pg_catalog.jsonb_agg(
                                          pg_catalog.jsonb_build_object(
                                            'id', p.id, 'altText', p.alt_text,
                                            'caption', p.caption, 'credit', p.credit)
                                          ORDER BY p.created_at, p.id), '[]')
                                   FROM engage.story_picture AS p
                                   JOIN app.file AS i ON i.tenant_id = p.tenant_id AND i.id = p.file_id
                                  WHERE p.tenant_id = s.tenant_id AND p.story_id = s.id))
                               ORDER BY s.published_at DESC, s.id), '[]')
               FROM shown AS s)) END
    FROM (SELECT) AS one
    LEFT JOIN funder AS f ON true;
END;

-- Where a picture's bytes are, for a picture public_stories() would show.
CREATE FUNCTION engage.public_story_picture(slug text, story_id uuid, picture_id uuid)
  RETURNS TABLE (storage_key text, content_type text, size_bytes bigint, sha256 bytea)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT i.storage_key, i.content_type, i.size_bytes, i.sha256
    FROM app.tenant AS t
    JOIN app.tenant_module AS m ON m.tenant_id = t.id AND m.module = 'engage' AND m.enabled
    JOIN engage.public_page AS g ON g.tenant_id = t.id AND g.published AND g.show_stories
    JOIN engage.story AS s ON s.tenant_id = t.id AND s.state = 'published'
    JOIN engage.story_picture AS p ON p.tenant_id = s.tenant_id AND p.story_id = s.id
    JOIN app.file AS i ON i.tenant_id = p.tenant_id AND i.id = p.file_id
   WHERE t.slug = public_story_picture.slug AND t.status = 'active'
     AND s.id = public_story_picture.story_id AND p.id = public_story_picture.picture_id
     AND EXISTS (SELECT FROM engage.story_consent AS c
                  WHERE c.tenant_id = s.tenant_id AND c.story_id = s.id)
     AND NOT EXISTS (
       SELECT FROM engage.story_consent AS c
         LEFT JOIN party.party AS q ON q.tenant_id = c.tenant_id AND q.id = c.person_id
        WHERE c.tenant_id = s.tenant_id AND c.story_id = s.id
          AND (c.withdrawn_on IS NOT NULL OR q.id IS NULL
               OR q.status NOT IN ('active', 'archived')));
END;

-- The approved erasure of the stories a person is in (ADR 0027), run by the
-- erasure job after party.erase_party(), in the tenant set in the
-- transaction. A published story comes down, which deletes its pictures. The
-- words of every story they are in are cleared, because a story's words are
-- about the people in it. A picture in a draft goes if it shows them. The
-- consent rows stay, as the record that consent was held. A repeat call
-- changes nothing further. It writes no audit event: the erasure's own event
-- covers it.
CREATE FUNCTION engage.erase_subject(party_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  stories integer;
  pictures integer;
  drafted integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM party.party p
   WHERE p.tenant_id = erase_tenant AND p.id = erase_subject.party_id AND p.status = 'erased';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A party''s stories are erased only once the party is erased in this tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  -- A draft forgets the picture, or nobody could publish it afterwards.
  DELETE FROM engage.story_picture p
   USING engage.story s
   WHERE p.tenant_id = erase_tenant AND s.tenant_id = p.tenant_id AND s.id = p.story_id
     AND s.state = 'draft'
     AND EXISTS (
       SELECT FROM engage.story_picture_person w
         JOIN engage.story_consent c ON c.tenant_id = w.tenant_id AND c.id = w.consent_id
        WHERE w.tenant_id = p.tenant_id AND w.picture_id = p.id
          AND c.person_id = erase_subject.party_id);
  GET DIAGNOSTICS drafted = ROW_COUNT;

  UPDATE engage.story_picture p SET file_id = NULL, alt_text = 'erased', caption = NULL, credit = NULL
   WHERE p.tenant_id = erase_tenant AND p.file_id IS NOT NULL
     AND EXISTS (
       SELECT FROM engage.story_picture_person w
         JOIN engage.story_consent c ON c.tenant_id = w.tenant_id AND c.id = w.consent_id
        WHERE w.tenant_id = p.tenant_id AND w.picture_id = p.id
          AND c.person_id = erase_subject.party_id);
  GET DIAGNOSTICS pictures = ROW_COUNT;

  UPDATE engage.story s
     SET title = 'erased', body = '',
         state = CASE s.state WHEN 'published' THEN 'withdrawn' ELSE s.state END,
         withdrawal_reason = CASE s.state WHEN 'published' THEN 'person_gone'
                                          ELSE s.withdrawal_reason END
   WHERE s.tenant_id = erase_tenant AND (s.title <> 'erased' OR s.body <> '')
     AND EXISTS (SELECT FROM engage.story_consent c
                  WHERE c.tenant_id = s.tenant_id AND c.story_id = s.id
                    AND c.person_id = erase_subject.party_id);
  GET DIAGNOSTICS stories = ROW_COUNT;

  -- What the pictures of a story already taken down said they showed.
  UPDATE engage.story_picture p SET alt_text = 'erased', caption = NULL, credit = NULL
   WHERE p.tenant_id = erase_tenant AND p.file_id IS NULL
     AND (p.alt_text <> 'erased' OR p.caption IS NOT NULL OR p.credit IS NOT NULL)
     AND EXISTS (SELECT FROM engage.story_consent c
                  WHERE c.tenant_id = p.tenant_id AND c.story_id = p.story_id
                    AND c.person_id = erase_subject.party_id);

  RETURN pg_catalog.jsonb_build_object('engage.story', stories,
                                       'engage.story_picture', pictures + drafted);
END
$function$;

-- Each owner reads only what its function needs, through a policy naming it
-- on each table, since the three reads run with no tenant set.
GRANT USAGE ON SCHEMA app, engage, grants, party TO owner_engage_public_funding;
GRANT USAGE ON SCHEMA app, engage, party
   TO owner_engage_public_stories, owner_engage_public_story_picture, owner_engage_erase_subject;
GRANT EXECUTE ON FUNCTION app.current_tenant_id()
   TO owner_engage_public_funding, owner_engage_public_stories,
      owner_engage_public_story_picture, owner_engage_erase_subject;
GRANT SELECT (id, slug, name, status, timezone, fiscal_year_start_month) ON app.tenant
   TO owner_engage_public_funding;
GRANT SELECT (id, slug, status) ON app.tenant
   TO owner_engage_public_stories, owner_engage_public_story_picture;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module
   TO owner_engage_public_funding, owner_engage_public_stories, owner_engage_public_story_picture;
GRANT SELECT (tenant_id, heading, introduction, show_stories, show_awards, show_amounts,
              include_individuals, awards_from, published)
   ON engage.public_page TO owner_engage_public_funding;
GRANT SELECT (tenant_id, heading, show_stories, published) ON engage.public_page
   TO owner_engage_public_stories;
GRANT SELECT (tenant_id, show_stories, published) ON engage.public_page
   TO owner_engage_public_story_picture;
GRANT SELECT (tenant_id, application_id) ON engage.unlisted_award TO owner_engage_public_funding;
GRANT SELECT (tenant_id, id, application_id, outcome, amount_minor, currency, released_at)
   ON grants.decision TO owner_engage_public_funding;
GRANT SELECT (tenant_id, id, round_id, organisation_id, applicant_kind)
   ON grants.application TO owner_engage_public_funding;
GRANT SELECT (tenant_id, id, programme_id, title) ON grants.round TO owner_engage_public_funding;
GRANT SELECT (tenant_id, id, title) ON grants.programme TO owner_engage_public_funding;
GRANT SELECT (tenant_id, id, application_id, status, effective_on, created_at)
   ON grants.grant_status TO owner_engage_public_funding;
GRANT SELECT (tenant_id, id, name) ON party.organisation TO owner_engage_public_funding;
GRANT SELECT (tenant_id, id, status) ON party.party
   TO owner_engage_public_funding, owner_engage_public_stories,
      owner_engage_public_story_picture, owner_engage_erase_subject;
GRANT SELECT (tenant_id, id, title, body, state, published_at) ON engage.story
   TO owner_engage_public_stories;
GRANT SELECT (tenant_id, id, state) ON engage.story TO owner_engage_public_story_picture;
GRANT SELECT (tenant_id, story_id, person_id, withdrawn_on) ON engage.story_consent
   TO owner_engage_public_stories, owner_engage_public_story_picture;
GRANT SELECT (tenant_id, id, story_id, file_id, alt_text, caption, credit, created_at)
   ON engage.story_picture TO owner_engage_public_stories;
GRANT SELECT (tenant_id, id, story_id, file_id) ON engage.story_picture
   TO owner_engage_public_story_picture;
GRANT SELECT (tenant_id, id, content_type, scan_state, released_at, erased_at) ON app.file
   TO owner_engage_public_stories;
GRANT SELECT (tenant_id, id, scan_state, released_at, erased_at, storage_key, content_type,
              size_bytes, sha256)
   ON app.file TO owner_engage_public_story_picture;

GRANT SELECT, UPDATE (title, body, state, withdrawn_at, withdrawal_reason, updated_at)
   ON engage.story TO owner_engage_erase_subject;
GRANT SELECT (tenant_id, id, story_id, person_id) ON engage.story_consent
   TO owner_engage_erase_subject;
GRANT SELECT, DELETE, UPDATE (file_id, removed_at, alt_text, caption, credit, updated_at, updated_by)
   ON engage.story_picture TO owner_engage_erase_subject;
GRANT SELECT (tenant_id, picture_id, consent_id) ON engage.story_picture_person
   TO owner_engage_erase_subject;
GRANT SELECT (tenant_id, id, released_at), UPDATE (released_at) ON app.file
   TO owner_engage_erase_subject;
GRANT EXECUTE ON FUNCTION app.release_file(uuid) TO owner_engage_erase_subject;

CREATE POLICY public_funding_select ON app.tenant FOR SELECT
  TO owner_engage_public_funding USING (status = 'active');
CREATE POLICY public_funding_select ON app.tenant_module FOR SELECT
  TO owner_engage_public_funding USING (module IN ('engage', 'grants'));
CREATE POLICY public_funding_select ON engage.public_page FOR SELECT
  TO owner_engage_public_funding USING (true);
CREATE POLICY public_funding_select ON engage.unlisted_award FOR SELECT
  TO owner_engage_public_funding USING (true);
CREATE POLICY public_funding_select ON grants.decision FOR SELECT
  TO owner_engage_public_funding USING (outcome = 'accepted' AND released_at IS NOT NULL);
CREATE POLICY public_funding_select ON grants.application FOR SELECT
  TO owner_engage_public_funding USING (true);
CREATE POLICY public_funding_select ON grants.round FOR SELECT
  TO owner_engage_public_funding USING (true);
CREATE POLICY public_funding_select ON grants.programme FOR SELECT
  TO owner_engage_public_funding USING (true);
CREATE POLICY public_funding_select ON grants.grant_status FOR SELECT
  TO owner_engage_public_funding USING (true);
CREATE POLICY public_funding_select ON party.organisation FOR SELECT
  TO owner_engage_public_funding USING (true);
CREATE POLICY public_funding_select ON party.party FOR SELECT
  TO owner_engage_public_funding USING (kind = 'organisation');

CREATE POLICY public_stories_select ON app.tenant FOR SELECT
  TO owner_engage_public_stories USING (status = 'active');
CREATE POLICY public_stories_select ON app.tenant_module FOR SELECT
  TO owner_engage_public_stories USING (module = 'engage');
CREATE POLICY public_stories_select ON engage.public_page FOR SELECT
  TO owner_engage_public_stories USING (published AND show_stories);
CREATE POLICY public_stories_select ON engage.story FOR SELECT
  TO owner_engage_public_stories USING (state = 'published');
CREATE POLICY public_stories_select ON engage.story_consent FOR SELECT
  TO owner_engage_public_stories USING (true);
CREATE POLICY public_stories_select ON engage.story_picture FOR SELECT
  TO owner_engage_public_stories USING (file_id IS NOT NULL);
CREATE POLICY public_stories_select ON party.party FOR SELECT
  TO owner_engage_public_stories USING (kind = 'person');
CREATE POLICY public_stories_select ON app.file FOR SELECT
  TO owner_engage_public_stories
  USING (scan_state = 'clean' AND released_at IS NULL AND erased_at IS NULL
         AND content_type IN ('image/jpeg', 'image/png'));

CREATE POLICY public_story_picture_select ON app.tenant FOR SELECT
  TO owner_engage_public_story_picture USING (status = 'active');
CREATE POLICY public_story_picture_select ON app.tenant_module FOR SELECT
  TO owner_engage_public_story_picture USING (module = 'engage');
CREATE POLICY public_story_picture_select ON engage.public_page FOR SELECT
  TO owner_engage_public_story_picture USING (published AND show_stories);
CREATE POLICY public_story_picture_select ON engage.story FOR SELECT
  TO owner_engage_public_story_picture USING (state = 'published');
CREATE POLICY public_story_picture_select ON engage.story_consent FOR SELECT
  TO owner_engage_public_story_picture USING (true);
CREATE POLICY public_story_picture_select ON engage.story_picture FOR SELECT
  TO owner_engage_public_story_picture USING (file_id IS NOT NULL);
CREATE POLICY public_story_picture_select ON party.party FOR SELECT
  TO owner_engage_public_story_picture USING (kind = 'person');
CREATE POLICY public_story_picture_select ON app.file FOR SELECT
  TO owner_engage_public_story_picture
  USING (scan_state = 'clean' AND released_at IS NULL AND erased_at IS NULL
         AND content_type IN ('image/jpeg', 'image/png'));

REVOKE ALL ON FUNCTION engage.public_funding(text, uuid, integer, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION engage.public_stories(text, uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION engage.public_story_picture(text, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION engage.erase_subject(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION engage.public_funding(text, uuid, integer, text, integer) TO app_api;
GRANT EXECUTE ON FUNCTION engage.public_stories(text, uuid, integer) TO app_api;
GRANT EXECUTE ON FUNCTION engage.public_story_picture(text, uuid, uuid) TO app_api;
GRANT EXECUTE ON FUNCTION engage.erase_subject(uuid) TO app_worker;

GRANT CREATE ON SCHEMA engage
   TO owner_engage_public_funding, owner_engage_public_stories,
      owner_engage_public_story_picture, owner_engage_erase_subject;
ALTER FUNCTION engage.public_funding(text, uuid, integer, text, integer)
  OWNER TO owner_engage_public_funding;
ALTER FUNCTION engage.public_stories(text, uuid, integer) OWNER TO owner_engage_public_stories;
ALTER FUNCTION engage.public_story_picture(text, uuid, uuid)
  OWNER TO owner_engage_public_story_picture;
ALTER FUNCTION engage.erase_subject(uuid) OWNER TO owner_engage_erase_subject;
REVOKE CREATE ON SCHEMA engage
  FROM owner_engage_public_funding, owner_engage_public_stories,
       owner_engage_public_story_picture, owner_engage_erase_subject;
