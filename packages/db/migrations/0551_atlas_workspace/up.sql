-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0551, up: what a workspace adds to the Funding Map (issue 365,
-- ADR 0086): its settings, its themes and the words that mark each, where it
-- says an unplaced grant belongs, the gaps it has noted with the stages they
-- move through, and the views it has saved. Every table is a tenant table
-- under app.enable_tenant_rls(), with column grants. No table names a person
-- but the members who wrote in it. Lists and caps copy the contracts in
-- modules/atlas/src/contracts; test/atlas/contracts.test.ts reads them back.

-- One row for the workspace, made when somebody first sets the tool up.
CREATE TABLE atlas.setting (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- How many financial years a page shows until somebody asks for others.
  years smallint NOT NULL DEFAULT 5 CHECK (years BETWEEN 1 AND 20),
  -- A place and cause with this many grants or fewer from others counts as thin.
  few_grants smallint NOT NULL DEFAULT 3 CHECK (few_grants BETWEEN 0 AND 1000),
  -- Where one size of grant ends and the next starts, in minor units, lowest first.
  size_edges bigint[] NOT NULL DEFAULT '{100000,1000000,5000000,10000000,50000000,100000000}'
    CONSTRAINT setting_size_edges CHECK (cardinality(size_edges) BETWEEN 1 AND 12
      AND array_position(size_edges, NULL) IS NULL AND 1 <= ALL (size_edges)
      AND 9007199254740991 >= ALL (size_edges)),
  -- This workspace as open data names it, so its own grants are not counted as somebody else's.
  own_funder_id uuid REFERENCES atlas.open_funder (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('atlas.setting');
CREATE TRIGGER set_created_at BEFORE INSERT ON atlas.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON atlas.setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON atlas.setting AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT,
      INSERT (tenant_id, years, few_grants, size_edges, own_funder_id, created_by, updated_by),
      UPDATE (years, few_grants, size_edges, own_funder_id, updated_by)
   ON atlas.setting TO app_api;
GRANT SELECT ON atlas.setting TO app_worker;

-- A cause in the workspace's own words. One in use by a gap is archived, not deleted.
CREATE TABLE atlas.theme (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT theme_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  description text CHECK (char_length(description) BETWEEN 1 AND 500)
    CONSTRAINT theme_description_text CHECK (description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- A grant is in the theme when it uses any one of these words or phrases.
  words text[] NOT NULL CONSTRAINT theme_words CHECK (cardinality(words) BETWEEN 1 AND 40
    AND array_position(words, NULL) IS NULL AND char_length(array_to_string(words, '')) <= 2400
    AND array_to_string(words, '') !~ '[[:cntrl:]]'),
  position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 999),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('atlas.theme');
CREATE TRIGGER set_created_at BEFORE INSERT ON atlas.theme
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON atlas.theme
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON atlas.theme AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT,
      INSERT (tenant_id, name, description, words, position, created_by, updated_by),
      UPDATE (name, description, words, position, archived_at, updated_by)
   ON atlas.theme TO app_api;
GRANT SELECT ON atlas.theme TO app_worker;

CREATE UNIQUE INDEX theme_name ON atlas.theme (tenant_id, lower(name)) WHERE archived_at IS NULL;

-- Where the workspace says a place belongs that the lookup could not place.
-- place_key is atlas.open_grant's: a code, or a name in lower case.
CREATE TABLE atlas.place_choice (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  place_key text NOT NULL CHECK (char_length(place_key) BETWEEN 1 AND 200 AND place_key !~ '[[:cntrl:]]'),
  place_name text NOT NULL CHECK (char_length(place_name) BETWEEN 1 AND 200)
    CONSTRAINT place_choice_place_name_text CHECK (place_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  region_code text NOT NULL CHECK (region_code IN (
    'E12000001', 'E12000002', 'E12000003', 'E12000004', 'E12000005', 'E12000006', 'E12000007',
    'E12000008', 'E12000009', 'E92000001', 'W92000004', 'S92000003', 'N92000002', 'UK', 'XX')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, place_key),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('atlas.place_choice');
CREATE TRIGGER set_created_at BEFORE INSERT ON atlas.place_choice
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON atlas.place_choice
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      DELETE,
      INSERT (tenant_id, place_key, place_name, region_code, created_by, updated_by),
      UPDATE (place_name, region_code, updated_by)
   ON atlas.place_choice TO app_api;
GRANT SELECT ON atlas.place_choice TO app_worker;

-- The stages a gap moves through, in the workspace's own words.
CREATE TABLE atlas.gap_stage (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60)
    CONSTRAINT gap_stage_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- A gap in a closing stage is finished with.
  closes boolean NOT NULL DEFAULT false,
  position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 999),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('atlas.gap_stage');
CREATE TRIGGER set_created_at BEFORE INSERT ON atlas.gap_stage
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON atlas.gap_stage
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON atlas.gap_stage AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT,
      INSERT (tenant_id, name, closes, position, created_by, updated_by),
      UPDATE (name, closes, position, archived_at, updated_by)
   ON atlas.gap_stage TO app_api;
GRANT SELECT ON atlas.gap_stage TO app_worker;

CREATE UNIQUE INDEX gap_stage_name ON atlas.gap_stage (tenant_id, lower(name)) WHERE archived_at IS NULL;

-- A place, a cause or both that few others fund, as somebody noted it. What
-- it is about and the figures of the day are fixed.
CREATE TABLE atlas.gap (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT gap_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  why text CHECK (char_length(why) BETWEEN 1 AND 2000)
    CONSTRAINT gap_why_text CHECK (why !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  region_code text CHECK (region_code IN (
    'E12000001', 'E12000002', 'E12000003', 'E12000004', 'E12000005', 'E12000006', 'E12000007',
    'E12000008', 'E12000009', 'E92000001', 'W92000004', 'S92000003', 'N92000002', 'UK', 'XX')),
  theme_id uuid,
  stage_id uuid NOT NULL,
  owner_id uuid,
  review_on date,
  -- What the map said on the day it was noted, so staff can see what has moved since.
  first_year_on date NOT NULL,
  last_year_on date NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  grants_then integer NOT NULL CHECK (grants_then >= 0),
  amount_then_minor bigint NOT NULL CHECK (amount_then_minor >= 0),
  own_grants_then integer NOT NULL CHECK (own_grants_then >= 0),
  own_amount_then_minor bigint NOT NULL CHECK (own_amount_then_minor >= 0),
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT gap_about CHECK (region_code IS NOT NULL OR theme_id IS NOT NULL),
  CONSTRAINT gap_years CHECK (last_year_on >= first_year_on),
  FOREIGN KEY (tenant_id, theme_id) REFERENCES atlas.theme (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, stage_id) REFERENCES atlas.gap_stage (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, owner_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('atlas.gap');
CREATE TRIGGER set_created_at BEFORE INSERT ON atlas.gap
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON atlas.gap
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON atlas.gap AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT,
      INSERT (tenant_id, title, why, region_code, theme_id, stage_id, owner_id, review_on, first_year_on,
              last_year_on, currency, grants_then, amount_then_minor, own_grants_then,
              own_amount_then_minor, created_by, updated_by),
      UPDATE (title, why, stage_id, owner_id, review_on, closed_at, updated_by)
   ON atlas.gap TO app_api;
GRANT SELECT ON atlas.gap TO app_worker;

CREATE INDEX gap_stage_of ON atlas.gap (tenant_id, stage_id);
CREATE INDEX gap_theme_of ON atlas.gap (tenant_id, theme_id);

-- What staff have found out or decided about a gap. A note is never changed.
CREATE TABLE atlas.gap_note (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gap_id uuid NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000)
    CONSTRAINT gap_note_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, gap_id) REFERENCES atlas.gap (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('atlas.gap_note');
CREATE TRIGGER set_created_at BEFORE INSERT ON atlas.gap_note
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE POLICY deny_delete ON atlas.gap_note AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
CREATE POLICY deny_update ON atlas.gap_note AS RESTRICTIVE FOR UPDATE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT,
      INSERT (tenant_id, gap_id, body, created_by)
   ON atlas.gap_note TO app_api;
GRANT SELECT ON atlas.gap_note TO app_worker;

CREATE INDEX gap_note_gap ON atlas.gap_note (tenant_id, gap_id, created_at);

-- A set of choices on the map, kept under a name.
CREATE TABLE atlas.saved_view (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT saved_view_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The page's own filters, checked by the contracts.
  filters jsonb NOT NULL CHECK (jsonb_typeof(filters) = 'object' AND octet_length(filters::text) <= 4000),
  -- Whether everybody who can open the map sees it, or only the member who saved it.
  shared boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('atlas.saved_view');
CREATE TRIGGER set_created_at BEFORE INSERT ON atlas.saved_view
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE POLICY deny_update ON atlas.saved_view AS RESTRICTIVE FOR UPDATE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT,
      DELETE,
      INSERT (tenant_id, name, filters, shared, created_by)
   ON atlas.saved_view TO app_api;
GRANT SELECT ON atlas.saved_view TO app_worker;

CREATE UNIQUE INDEX saved_view_name ON atlas.saved_view (tenant_id, created_by, lower(name));

-- The search a theme's words make: any one of them, each phrase word for word.
CREATE FUNCTION atlas.theme_query(words text[])
  RETURNS tsquery
  LANGUAGE sql
  IMMUTABLE
  PARALLEL SAFE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT COALESCE(
    pg_catalog.string_agg('(' || q.query::text || ')', ' | '), '')::tsquery
    FROM (SELECT pg_catalog.phraseto_tsquery('pg_catalog.english'::regconfig, w.word) AS query
            FROM pg_catalog.unnest(theme_query.words) AS w(word)) AS q
   WHERE q.query::text <> '';
END;

-- Which of the workspace's themes each of its own texts is in, read as open
-- data is: the text's place in the list, from 1, and the theme's id.
CREATE FUNCTION atlas.themes_of(texts text[])
  RETURNS TABLE (place integer, theme_id uuid)
  LANGUAGE sql
  STABLE
  PARALLEL SAFE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH said AS MATERIALIZED (
    SELECT a.ord::integer AS ord, pg_catalog.to_tsvector('pg_catalog.english'::regconfig, a.about) AS words
      FROM pg_catalog.unnest(themes_of.texts) WITH ORDINALITY AS a(about, ord)
  ), sought AS MATERIALIZED (
    SELECT t.id, atlas.theme_query(t.words) AS query FROM atlas.theme AS t
  )
  SELECT said.ord, sought.id FROM said JOIN sought ON said.words @@ sought.query;
END;

-- The calendar year that the financial year holding a day starts in, for a
-- year that starts in the month given, 1 to 12.
CREATE FUNCTION atlas.year_of(day date, year_start integer)
  RETURNS integer
  LANGUAGE sql
  IMMUTABLE
  PARALLEL SAFE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT pg_catalog.date_part('year', year_of.day)::integer
         - CASE WHEN pg_catalog.date_part('month', year_of.day) < year_of.year_start THEN 1 ELSE 0 END;
END;

-- Which size a grant is, counted from 0 for the smallest.
CREATE FUNCTION atlas.size_of(amount_minor bigint, edges bigint[])
  RETURNS integer
  LANGUAGE sql
  IMMUTABLE
  PARALLEL SAFE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT pg_catalog.width_bucket(size_of.amount_minor, size_of.edges);
END;

REVOKE ALL ON FUNCTION atlas.theme_query(text[]), atlas.themes_of(text[]),
  atlas.year_of(date, integer), atlas.size_of(bigint, bigint[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION atlas.theme_query(text[]), atlas.themes_of(text[]),
  atlas.year_of(date, integer), atlas.size_of(bigint, bigint[]) TO app_api, app_worker;

-- The columns the warehouse contract sends, and the ones those are chosen or
-- counted by. A gap's title, reason and notes are not granted at all.
GRANT USAGE ON SCHEMA atlas TO app_warehouse;
GRANT SELECT (tenant_id, id, name) ON atlas.theme TO app_warehouse;
GRANT SELECT (tenant_id, id, name, closes) ON atlas.gap_stage TO app_warehouse;
GRANT SELECT (tenant_id, id, region_code, theme_id, stage_id, review_on, currency, grants_then,
              amount_then_minor, own_grants_then, own_amount_then_minor, closed_at, created_at)
  ON atlas.gap TO app_warehouse;
