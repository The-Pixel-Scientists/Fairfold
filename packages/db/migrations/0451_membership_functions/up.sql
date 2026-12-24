-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0451, up: the directory members choose to be in, and
-- Membership's three approved definer functions (ADR 0023, ADR 0078), each
-- with an owner role that owns nothing else.
--
-- membership.public_grades(slug) is behind reading what an organisation's
-- membership costs before sign-in, as people.public_vacancies() is for jobs
-- (ADR 0019, ADR 0035): it resolves the tenant from the slug inside itself
-- and returns the public fields of modules/membership/src/contracts/public.ts
-- and nothing else.
--
-- membership.public_directory(slug, ...) lists the members who chose to be
-- shown to anyone, and only where the organisation has opened its directory.
-- The public routes' rate limit guards both, and neither writes an audit
-- event.
--
-- membership.erase_evidence(member_id) is the only way the erasure job
-- deletes a member's evidence files. It refuses unless the member is erased.

-- What a member says about themselves for other people to read. Nobody is in
-- it until they choose to be.
CREATE TABLE membership.directory_entry (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL,
  shown boolean NOT NULL DEFAULT false,
  -- Whether they were told that anyone could read it when they last saved it.
  -- One saved for other members stays with them if the directory is opened.
  for_anyone boolean NOT NULL DEFAULT false,
  about text NOT NULL DEFAULT '' CHECK (char_length(about) <= 1000)
    CONSTRAINT directory_entry_about_text CHECK (about = '' OR about !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  place text NOT NULL DEFAULT '' CHECK (char_length(place) <= 100)
    CONSTRAINT directory_entry_place_text CHECK (place = '' OR place !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  link text NOT NULL DEFAULT ''
    CHECK (link = '' OR (char_length(link) <= 300 AND link ~ '^https://[^\s<>"]+$')),
  show_email boolean NOT NULL DEFAULT false,
  interest_ids uuid[] NOT NULL DEFAULT '{}'
    CONSTRAINT directory_entry_interest_ids CHECK (
      cardinality(interest_ids) <= 20 AND array_position(interest_ids, NULL) IS NULL),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, member_id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES membership.member (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX directory_entry_created_by ON membership.directory_entry (tenant_id, created_by);
CREATE INDEX directory_entry_updated_by ON membership.directory_entry (tenant_id, updated_by);
SELECT app.enable_tenant_rls('membership.directory_entry');
CREATE TRIGGER set_created_at BEFORE INSERT ON membership.directory_entry
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON membership.directory_entry
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE INDEX directory_entry_shown ON membership.directory_entry (tenant_id, member_id) WHERE shown;
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON membership.directory_entry
  FOR EACH ROW EXECUTE FUNCTION membership.keep_erased(
    '{}', 'member_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, member_id, shown, for_anyone, about, place, link, show_email,
              interest_ids, created_by, updated_by),
      UPDATE (member_id, shown, for_anyone, about, place, link, show_email, interest_ids,
              updated_by)
   ON membership.directory_entry TO app_api;
GRANT SELECT, DELETE ON membership.directory_entry TO app_worker;

-- One page of a tenant's directory by name: members in good standing who chose
-- to be shown. Good standing lasts for the organisation's days of grace after
-- a term ends. words match any part of a name, a place, what someone says or
-- an interest. With public_only it holds just those who agreed to be read by
-- anyone. It runs as its caller, so row-level security bounds app_api.
CREATE FUNCTION membership.directory_page(
    tenant uuid, words text, interest uuid, after_name text, after_id uuid, page_size integer,
    public_only boolean)
  RETURNS TABLE (
    member_id uuid,
    name text,
    organisation boolean,
    grade text,
    post_nominals text,
    about text,
    place text,
    link text,
    email text,
    interests text[],
    total bigint)
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH shown AS (
    SELECT m.id AS member_id,
           COALESCE(o.name, pg_catalog.btrim(pg_catalog.concat_ws(' ', p.given_name, p.family_name)))
             AS name,
           m.organisation_id IS NOT NULL AS organisation,
           g.name AS grade, g.post_nominals, e.about, e.place, e.link,
           CASE WHEN e.show_email THEN p.email END AS email,
           ARRAY(SELECT i.name FROM membership.list_item AS i
                  WHERE i.tenant_id = e.tenant_id AND i.id = ANY (e.interest_ids)
                  ORDER BY i.position, i.id) AS interests
      FROM membership.directory_entry AS e
      JOIN membership.member AS m ON m.tenant_id = e.tenant_id AND m.id = e.member_id
      JOIN membership.grade AS g ON g.tenant_id = m.tenant_id AND g.id = m.grade_id
      JOIN membership.setting AS s ON s.tenant_id = e.tenant_id
      JOIN app.tenant AS t ON t.id = e.tenant_id
      LEFT JOIN party.person AS p ON p.tenant_id = m.tenant_id AND p.id = m.person_id
      LEFT JOIN party.organisation AS o
             ON o.tenant_id = m.tenant_id AND o.id = m.organisation_id
     WHERE e.tenant_id = directory_page.tenant AND e.shown AND m.status = 'member'
       AND s.directory <> 'off' AND (e.for_anyone OR NOT directory_page.public_only)
       AND (directory_page.interest IS NULL OR directory_page.interest = ANY (e.interest_ids))
       AND EXISTS (
             SELECT FROM membership.term AS r
              WHERE r.tenant_id = m.tenant_id AND r.member_id = m.id
                AND (m.returned_on IS NULL OR r.ends_on IS NULL OR r.ends_on >= m.returned_on)
                AND r.starts_on <= (pg_catalog.now() AT TIME ZONE t.timezone)::date
                AND (r.ends_on IS NULL
                     OR r.ends_on + s.grace_days >= (pg_catalog.now() AT TIME ZONE t.timezone)::date))
  ), found AS (
    SELECT n.* FROM shown AS n
     WHERE n.name <> ''
       AND (directory_page.words = ''
            OR pg_catalog.strpos(
                 pg_catalog.lower(pg_catalog.concat_ws(
                   ' ', n.name, n.place, n.about, pg_catalog.array_to_string(n.interests, ' '))),
                 pg_catalog.lower(directory_page.words)) > 0)
  )
  SELECT f.member_id, f.name, f.organisation, f.grade, f.post_nominals, f.about, f.place, f.link,
         f.email, f.interests, (SELECT pg_catalog.count(*) FROM found)
    FROM found AS f
   WHERE directory_page.after_name IS NULL
      OR (pg_catalog.lower(f.name), f.member_id)
         > (pg_catalog.lower(directory_page.after_name), directory_page.after_id)
   ORDER BY pg_catalog.lower(f.name), f.member_id
   LIMIT LEAST(GREATEST(directory_page.page_size, 1), 101);
END;
REVOKE ALL ON FUNCTION membership.directory_page(uuid, text, uuid, text, uuid, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION membership.directory_page(uuid, text, uuid, text, uuid, integer, boolean)
   TO app_api, owner_membership_public_directory;

CREATE FUNCTION membership.public_directory(
    slug text, words text, interest uuid, after_name text, after_id uuid, page_size integer)
  RETURNS TABLE (
    member_id uuid,
    name text,
    organisation boolean,
    grade text,
    post_nominals text,
    about text,
    place text,
    link text,
    email text,
    interests text[],
    total bigint)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT d.*
    FROM app.tenant AS t
    JOIN app.tenant_module AS m ON m.tenant_id = t.id
    JOIN membership.setting AS s ON s.tenant_id = t.id
   CROSS JOIN LATERAL membership.directory_page(
           t.id, public_directory.words, public_directory.interest, public_directory.after_name,
           public_directory.after_id, public_directory.page_size, true) AS d
   WHERE t.slug = public_directory.slug AND t.status = 'active'
     AND m.module = 'membership' AND m.enabled AND s.directory = 'anyone';
END;

GRANT USAGE ON SCHEMA app, party, membership TO owner_membership_public_directory;
GRANT SELECT (id, slug, status, timezone) ON app.tenant TO owner_membership_public_directory;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module TO owner_membership_public_directory;
GRANT SELECT (tenant_id, id, given_name, family_name, email)
   ON party.person TO owner_membership_public_directory;
GRANT SELECT (tenant_id, id, name) ON party.organisation TO owner_membership_public_directory;
GRANT SELECT (tenant_id, directory, grace_days) ON membership.setting TO owner_membership_public_directory;
GRANT SELECT (tenant_id, id, person_id, organisation_id, status, grade_id, returned_on)
   ON membership.member TO owner_membership_public_directory;
GRANT SELECT (tenant_id, id, name, post_nominals) ON membership.grade TO owner_membership_public_directory;
GRANT SELECT (tenant_id, id, name, position) ON membership.list_item TO owner_membership_public_directory;
GRANT SELECT (tenant_id, member_id, starts_on, ends_on) ON membership.term TO owner_membership_public_directory;
GRANT SELECT (tenant_id, member_id, shown, for_anyone, about, place, link, show_email, interest_ids)
   ON membership.directory_entry TO owner_membership_public_directory;
CREATE POLICY public_directory_select ON app.tenant FOR SELECT
  TO owner_membership_public_directory USING (true);
CREATE POLICY public_directory_select ON app.tenant_module FOR SELECT
  TO owner_membership_public_directory USING (true);
CREATE POLICY public_directory_select ON party.person FOR SELECT
  TO owner_membership_public_directory USING (true);
CREATE POLICY public_directory_select ON party.organisation FOR SELECT
  TO owner_membership_public_directory USING (true);
CREATE POLICY public_directory_select ON membership.setting FOR SELECT
  TO owner_membership_public_directory USING (true);
CREATE POLICY public_directory_select ON membership.member FOR SELECT
  TO owner_membership_public_directory USING (true);
CREATE POLICY public_directory_select ON membership.grade FOR SELECT
  TO owner_membership_public_directory USING (true);
CREATE POLICY public_directory_select ON membership.list_item FOR SELECT
  TO owner_membership_public_directory USING (true);
CREATE POLICY public_directory_select ON membership.term FOR SELECT
  TO owner_membership_public_directory USING (true);
CREATE POLICY public_directory_select ON membership.directory_entry FOR SELECT
  TO owner_membership_public_directory USING (true);

REVOKE ALL ON FUNCTION membership.public_directory(text, text, uuid, text, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION membership.public_directory(text, text, uuid, text, uuid, integer) TO app_api;
GRANT CREATE ON SCHEMA membership TO owner_membership_public_directory;
ALTER FUNCTION membership.public_directory(text, text, uuid, text, uuid, integer) OWNER TO owner_membership_public_directory;
REVOKE CREATE ON SCHEMA membership FROM owner_membership_public_directory;

-- The grades people may apply for on the portal, in the organisation's order,
-- or one row with no grade where none is open.
-- Rows only for an active tenant with the tool on by an explicit row (ADR
-- 0024). Every not-found case returns no rows.
CREATE FUNCTION membership.public_grades(slug text)
  RETURNS TABLE (
    grade_id uuid,
    name text,
    who text,
    summary text,
    criteria text,
    post_nominals text,
    price_minor bigint,
    joining_minor bigint,
    months integer,
    currency text,
    intro text,
    directory_open boolean)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT g.id, g.name, g.who, g.summary, g.criteria, g.post_nominals, g.price_minor,
         g.joining_minor, g.months, s.currency, s.intro, s.directory = 'anyone'
    FROM app.tenant AS t
    JOIN app.tenant_module AS m ON m.tenant_id = t.id
    JOIN membership.setting AS s ON s.tenant_id = t.id
    LEFT JOIN membership.grade AS g
           ON g.tenant_id = t.id AND g.open AND g.archived_at IS NULL
   WHERE t.slug = public_grades.slug AND t.status = 'active'
     AND m.module = 'membership' AND m.enabled
   ORDER BY g.position, g.id
   LIMIT 100;
END;

GRANT USAGE ON SCHEMA app, membership TO owner_membership_public_grades;
GRANT SELECT (id, slug, status) ON app.tenant TO owner_membership_public_grades;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module TO owner_membership_public_grades;
GRANT SELECT (tenant_id, currency, intro, directory) ON membership.setting TO owner_membership_public_grades;
GRANT SELECT (tenant_id, id, name, who, summary, criteria, post_nominals, price_minor,
              joining_minor, months, open, position, archived_at)
   ON membership.grade TO owner_membership_public_grades;
CREATE POLICY public_grades_select ON app.tenant FOR SELECT
  TO owner_membership_public_grades USING (true);
CREATE POLICY public_grades_select ON app.tenant_module FOR SELECT
  TO owner_membership_public_grades USING (true);
CREATE POLICY public_grades_select ON membership.setting FOR SELECT
  TO owner_membership_public_grades USING (true);
CREATE POLICY public_grades_select ON membership.grade FOR SELECT
  TO owner_membership_public_grades USING (true);

REVOKE ALL ON FUNCTION membership.public_grades(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION membership.public_grades(text) TO app_api;
GRANT CREATE ON SCHEMA membership TO owner_membership_public_grades;
ALTER FUNCTION membership.public_grades(text) OWNER TO owner_membership_public_grades;
REVOKE CREATE ON SCHEMA membership FROM owner_membership_public_grades;

-- How many files went. Deleting a link releases its file for the sweep.
CREATE FUNCTION membership.erase_evidence(member_id uuid)
  RETURNS integer
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  party_id uuid;
  gone integer;
BEGIN
  SELECT COALESCE(m.person_id, m.organisation_id) INTO party_id
    FROM membership.member AS m
   WHERE m.tenant_id = erase_tenant AND m.id = erase_evidence.member_id;
  IF party_id IS NULL OR NOT party.is_erased(erase_tenant, party_id) THEN
    RAISE EXCEPTION 'Evidence is deleted here only for a member who is erased.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  DELETE FROM membership.evidence AS e
   WHERE e.tenant_id = erase_tenant AND e.member_id = erase_evidence.member_id;
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END
$function$;

GRANT USAGE ON SCHEMA app, party, membership TO owner_membership_erase_evidence;
GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.release_file(uuid) TO owner_membership_erase_evidence;
-- party.is_erased()'s owner grants its right (ADR 0023).
SET LOCAL ROLE owner_party_is_erased;
GRANT EXECUTE ON FUNCTION party.is_erased(uuid, uuid) TO owner_membership_erase_evidence;
RESET ROLE;
GRANT SELECT (tenant_id, id, person_id, organisation_id) ON membership.member TO owner_membership_erase_evidence;
GRANT SELECT (tenant_id, member_id, file_id), DELETE ON membership.evidence TO owner_membership_erase_evidence;
GRANT SELECT (tenant_id, id, released_at), UPDATE (released_at) ON app.file TO owner_membership_erase_evidence;

REVOKE ALL ON FUNCTION membership.erase_evidence(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION membership.erase_evidence(uuid) TO app_worker;
GRANT CREATE ON SCHEMA membership TO owner_membership_erase_evidence;
ALTER FUNCTION membership.erase_evidence(uuid) OWNER TO owner_membership_erase_evidence;
REVOKE CREATE ON SCHEMA membership FROM owner_membership_erase_evidence;
