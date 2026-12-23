-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0439, up: the Funding Map's open grants data (issue 365, ADR 0086).
-- These four tables are ADR 0086's named exception to rule 2: public data,
-- the same for every tenant, held once per deployment, with no tenant_id.
-- app_api and app_worker only read them, and see only the grants of a load
-- that finished.
--
-- The loader is five functions that app_worker alone may run, each owned by a
-- NOLOGIN role of its own that the roles script makes. A load is
-- started, given its grants in batches, and finished; finishing it swaps it
-- for the last one in one transaction, so nobody ever sees half a file.
-- Nothing here holds a person: a grant to an individual keeps no title, no
-- description and no recipient, and a check refuses one that does.

CREATE SCHEMA atlas AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA atlas FROM PUBLIC;
GRANT USAGE ON SCHEMA atlas TO app_api, app_worker;

-- Where the data comes from, as the operator set it. A source taken off the
-- operator's list is withdrawn: its row stays, so its credit can still be
-- given for a figure somebody noted down, and its grants go.
CREATE TABLE atlas.source (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 99),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200 AND title !~ '[[:cntrl:]]'),
  licence text NOT NULL CHECK (char_length(licence) BETWEEN 1 AND 200 AND licence !~ '[[:cntrl:]]'),
  licence_url text NOT NULL CHECK (char_length(licence_url) <= 500 AND licence_url ~ '^https?://[^[:space:]]+$'),
  credit text NOT NULL CHECK (char_length(credit) BETWEEN 1 AND 500 AND credit !~ '[[:cntrl:]]'),
  since date,
  -- The finished load people see. None before the first, or once withdrawn.
  current_load_id uuid,
  last_checked_at timestamptz,
  -- Why the last check failed, or null when it worked.
  last_failure text CHECK (last_failure IN ('unavailable', 'refused', 'unreadable', 'too_large', 'too_few')),
  withdrawn_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT source_withdrawn CHECK (withdrawn_at IS NULL OR current_load_id IS NULL)
);

-- One reading of a source's file. Its row outlives its grants, as the record
-- of what was loaded and when.
CREATE TABLE atlas.source_load (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES atlas.source (id) ON DELETE RESTRICT,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  replaced_at timestamptz,
  -- Given up: refused, failed part way, or overtaken by another load of the source.
  abandoned_at timestamptz,
  -- The first day the operator asked for when it was read.
  since date,
  sha256 bytea CHECK (octet_length(sha256) = 32),
  -- What the server said this copy was, sent back to ask only for a newer one.
  etag text CHECK (char_length(etag) BETWEEN 1 AND 200 AND etag !~ '[[:cntrl:]]'),
  grants integer NOT NULL DEFAULT 0 CHECK (grants >= 0),
  -- Rows left out, by reason: {"no_id": 3}.
  left_out jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(left_out) = 'object'),
  CONSTRAINT source_load_finished CHECK (finished_at >= started_at),
  CONSTRAINT source_load_replaced CHECK (replaced_at >= finished_at),
  CONSTRAINT source_load_abandoned CHECK (abandoned_at IS NULL OR finished_at IS NULL),
  CONSTRAINT source_load_hash CHECK ((finished_at IS NULL) = (sha256 IS NULL))
);
CREATE INDEX source_load_source ON atlas.source_load (source_id, started_at DESC);
ALTER TABLE atlas.source ADD CONSTRAINT source_current_load
  FOREIGN KEY (current_load_id) REFERENCES atlas.source_load (id) ON DELETE RESTRICT;

-- A funder as open data names it. Its id stays the same from load to load, so
-- a workspace may point at one.
CREATE TABLE atlas.open_funder (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE CHECK (char_length(ref) BETWEEN 1 AND 200 AND ref !~ '[[:cntrl:]]'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 300 AND name !~ '[[:cntrl:]]')
);
CREATE INDEX open_funder_name ON atlas.open_funder USING gin (lower(name) ext.gin_trgm_ops);

-- A published grant. id is worked out from the source and the publisher's own
-- id for the grant, so a link to one still works after the next load.
CREATE TABLE atlas.open_grant (
  load_id uuid NOT NULL REFERENCES atlas.source_load (id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  grant_ref text NOT NULL CHECK (char_length(grant_ref) BETWEEN 1 AND 200 AND grant_ref !~ '[[:cntrl:]]'),
  funder_id uuid NOT NULL REFERENCES atlas.open_funder (id) ON DELETE RESTRICT,
  recipient_kind text NOT NULL CHECK (recipient_kind IN ('organisation', 'individual')),
  recipient_name text CHECK (char_length(recipient_name) BETWEEN 1 AND 300 AND recipient_name !~ '[[:cntrl:]]'),
  recipient_ref text CHECK (char_length(recipient_ref) BETWEEN 1 AND 200 AND recipient_ref !~ '[[:cntrl:]]'),
  title text CHECK (char_length(title) BETWEEN 1 AND 300 AND title !~ '[[:cntrl:]]'),
  description text CHECK (char_length(description) BETWEEN 1 AND 1000 AND description !~ '[[:cntrl:]]'),
  programme text CHECK (char_length(programme) BETWEEN 1 AND 300 AND programme !~ '[[:cntrl:]]'),
  -- The publisher's own subject headings, joined with semicolons.
  subjects text CHECK (char_length(subjects) BETWEEN 1 AND 500 AND subjects !~ '[[:cntrl:]]'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 0 AND 9007199254740991),
  awarded_on date NOT NULL CHECK (awarded_on BETWEEN '1900-01-01' AND '2199-12-31'),
  -- A nation or region's code, UK for more than one nation, or XX outside it.
  region_code text CHECK (region_code IN (
    'E12000001', 'E12000002', 'E12000003', 'E12000004', 'E12000005', 'E12000006', 'E12000007',
    'E12000008', 'E12000009', 'E92000001', 'W92000004', 'S92000003', 'N92000002', 'UK', 'XX')),
  place_name text CHECK (char_length(place_name) BETWEEN 1 AND 200 AND place_name !~ '[[:cntrl:]]'),
  -- What staff place it by when nothing here could: a code, or a name in lower case.
  place_key text CHECK (char_length(place_key) BETWEEN 1 AND 200 AND place_key !~ '[[:cntrl:]]'),
  -- Where the work happens, or where the recipient is based.
  placed_by text CHECK (placed_by IN ('delivery', 'recipient')),
  -- This grant's own licence and credit, where the source brings many publishers together.
  licence text CHECK (char_length(licence) BETWEEN 1 AND 200 AND licence !~ '[[:cntrl:]]'),
  licence_url text CHECK (char_length(licence_url) <= 500 AND licence_url ~ '^https?://[^[:space:]]+$'),
  publisher text CHECK (char_length(publisher) BETWEEN 1 AND 300 AND publisher !~ '[[:cntrl:]]'),
  -- False for a grant that an earlier source also has.
  counted boolean NOT NULL DEFAULT true,
  words tsvector GENERATED ALWAYS AS (
    to_tsvector('pg_catalog.english'::regconfig,
      coalesce(title, '') || ' ' || coalesce(programme, '') || ' ' || coalesce(subjects, '')
      || ' ' || coalesce(description, ''))) STORED,
  PRIMARY KEY (load_id, id),
  CONSTRAINT open_grant_individual CHECK (recipient_kind = 'organisation'
    OR (recipient_name IS NULL AND recipient_ref IS NULL AND title IS NULL AND description IS NULL)),
  CONSTRAINT open_grant_placed CHECK (region_code IS NULL OR place_key IS NULL)
);
CREATE INDEX open_grant_awarded ON atlas.open_grant (awarded_on DESC, id);
CREATE INDEX open_grant_funder ON atlas.open_grant (funder_id, awarded_on DESC);
CREATE INDEX open_grant_recipient_ref ON atlas.open_grant (recipient_ref, awarded_on DESC)
  WHERE recipient_ref IS NOT NULL;
CREATE INDEX open_grant_ref ON atlas.open_grant (grant_ref);
CREATE INDEX open_grant_place_key ON atlas.open_grant (place_key) WHERE place_key IS NOT NULL;
CREATE INDEX open_grant_words ON atlas.open_grant USING gin (words);
CREATE INDEX open_grant_recipient ON atlas.open_grant USING gin (lower(recipient_name) ext.gin_trgm_ops);

ALTER TABLE atlas.source ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.source FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas.source_load ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.source_load FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas.open_funder ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.open_funder FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas.open_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas.open_grant FORCE ROW LEVEL SECURITY;
CREATE POLICY reader_select ON atlas.source FOR SELECT TO app_api, app_worker USING (true);
CREATE POLICY reader_select ON atlas.source_load FOR SELECT TO app_api, app_worker USING (true);
CREATE POLICY reader_select ON atlas.open_funder FOR SELECT TO app_api, app_worker USING (true);
-- Only the load each source is showing, so no query can count half a file.
CREATE POLICY reader_select ON atlas.open_grant FOR SELECT TO app_api, app_worker
  USING (load_id IN (SELECT s.current_load_id FROM atlas.source AS s WHERE s.current_load_id IS NOT NULL));
SELECT app.deny_command(t, c)
  FROM unnest(ARRAY['atlas.source', 'atlas.source_load', 'atlas.open_funder',
                    'atlas.open_grant']::regclass[]) AS t,
       unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS c;
GRANT SELECT ON atlas.source, atlas.source_load, atlas.open_funder, atlas.open_grant
  TO app_api, app_worker;

-- Each loader function's own rights, and nothing past them.
GRANT USAGE ON SCHEMA atlas TO
  owner_atlas_set_open_sources, owner_atlas_start_open_load, owner_atlas_add_open_grants,
  owner_atlas_finish_open_load, owner_atlas_record_open_check;
GRANT SELECT, INSERT, UPDATE ON atlas.source TO owner_atlas_set_open_sources;
GRANT SELECT, UPDATE (current_load_id, last_checked_at, last_failure)
   ON atlas.source TO owner_atlas_finish_open_load;
GRANT SELECT, UPDATE (last_checked_at, last_failure) ON atlas.source TO owner_atlas_record_open_check;
GRANT SELECT ON atlas.source TO owner_atlas_start_open_load;
GRANT SELECT, UPDATE (etag, replaced_at) ON atlas.source_load TO owner_atlas_set_open_sources;
GRANT SELECT, INSERT (source_id, since), UPDATE (abandoned_at)
   ON atlas.source_load TO owner_atlas_start_open_load;
GRANT SELECT, UPDATE (grants) ON atlas.source_load TO owner_atlas_add_open_grants;
GRANT SELECT, UPDATE (finished_at, replaced_at, abandoned_at, sha256, etag, left_out)
   ON atlas.source_load TO owner_atlas_finish_open_load;
GRANT SELECT, UPDATE (abandoned_at) ON atlas.source_load TO owner_atlas_record_open_check;
GRANT SELECT, INSERT (ref, name), UPDATE (name) ON atlas.open_funder TO owner_atlas_add_open_grants;
GRANT INSERT (load_id, id, grant_ref, funder_id, recipient_kind, recipient_name, recipient_ref, title,
              description, programme, subjects, currency, amount_minor, awarded_on, region_code,
              place_name, place_key, placed_by, licence, licence_url, publisher)
   ON atlas.open_grant TO owner_atlas_add_open_grants;
GRANT SELECT, DELETE ON atlas.open_grant
   TO owner_atlas_start_open_load, owner_atlas_record_open_check;
GRANT SELECT, UPDATE (counted), DELETE ON atlas.open_grant
   TO owner_atlas_set_open_sources, owner_atlas_finish_open_load;
CREATE POLICY loader_select ON atlas.source FOR SELECT
  TO owner_atlas_set_open_sources, owner_atlas_start_open_load,
     owner_atlas_finish_open_load, owner_atlas_record_open_check
  USING (true);
CREATE POLICY loader_insert ON atlas.source FOR INSERT
  TO owner_atlas_set_open_sources
  WITH CHECK (true);
CREATE POLICY loader_update ON atlas.source FOR UPDATE
  TO owner_atlas_set_open_sources, owner_atlas_finish_open_load,
     owner_atlas_record_open_check
  USING (true) WITH CHECK (true);
CREATE POLICY loader_select ON atlas.source_load FOR SELECT
  TO owner_atlas_set_open_sources, owner_atlas_start_open_load,
     owner_atlas_add_open_grants, owner_atlas_finish_open_load,
     owner_atlas_record_open_check
  USING (true);
CREATE POLICY loader_insert ON atlas.source_load FOR INSERT
  TO owner_atlas_start_open_load
  WITH CHECK (true);
CREATE POLICY loader_update ON atlas.source_load FOR UPDATE
  TO owner_atlas_set_open_sources, owner_atlas_start_open_load,
     owner_atlas_add_open_grants, owner_atlas_finish_open_load,
     owner_atlas_record_open_check
  USING (true) WITH CHECK (true);
CREATE POLICY loader_select ON atlas.open_funder FOR SELECT
  TO owner_atlas_add_open_grants
  USING (true);
CREATE POLICY loader_insert ON atlas.open_funder FOR INSERT
  TO owner_atlas_add_open_grants
  WITH CHECK (true);
CREATE POLICY loader_update ON atlas.open_funder FOR UPDATE
  TO owner_atlas_add_open_grants
  USING (true) WITH CHECK (true);
CREATE POLICY loader_select ON atlas.open_grant FOR SELECT
  TO owner_atlas_set_open_sources, owner_atlas_start_open_load,
     owner_atlas_finish_open_load, owner_atlas_record_open_check
  USING (true);
CREATE POLICY loader_insert ON atlas.open_grant FOR INSERT
  TO owner_atlas_add_open_grants
  WITH CHECK (true);
CREATE POLICY loader_update ON atlas.open_grant FOR UPDATE
  TO owner_atlas_set_open_sources, owner_atlas_finish_open_load
  USING (true) WITH CHECK (true);
CREATE POLICY loader_delete ON atlas.open_grant FOR DELETE
  TO owner_atlas_set_open_sources, owner_atlas_start_open_load,
     owner_atlas_finish_open_load, owner_atlas_record_open_check
  USING (true);

-- Makes the sources exactly those the operator lists, in that order. One no
-- longer listed is withdrawn, and its grants go.
CREATE FUNCTION atlas.set_open_sources(sources jsonb)
  RETURNS void
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF pg_catalog.jsonb_typeof(set_open_sources.sources) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Sources come as a list.' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('atlas.open_grants'));
  -- A new first date needs the whole file again, so the next check asks for it.
  UPDATE atlas.source_load AS l SET etag = NULL
    FROM atlas.source AS s, pg_catalog.jsonb_array_elements(set_open_sources.sources) AS e
   WHERE l.id = s.current_load_id AND s.key = e ->> 'key' AND l.etag IS NOT NULL
     AND s.since IS DISTINCT FROM (e ->> 'since')::date;
  INSERT INTO atlas.source AS s (key, position, title, licence, licence_url, credit, since)
  SELECT r.key, (n.ord - 1)::smallint, r.title, r.licence, r.licence_url, r.credit, r.since
    FROM pg_catalog.jsonb_array_elements(set_open_sources.sources) WITH ORDINALITY AS n(item, ord),
         pg_catalog.jsonb_to_record(n.item) AS r(key text, title text, licence text, licence_url text,
                                                 credit text, since date)
  ON CONFLICT (key) DO UPDATE
    SET position = excluded.position, title = excluded.title, licence = excluded.licence,
        licence_url = excluded.licence_url, credit = excluded.credit, since = excluded.since,
        withdrawn_at = NULL;
  UPDATE atlas.source_load AS l SET replaced_at = pg_catalog.clock_timestamp()
    FROM atlas.source AS s
   WHERE l.id = s.current_load_id
     AND NOT EXISTS (SELECT FROM pg_catalog.jsonb_array_elements(set_open_sources.sources) AS e
                      WHERE e ->> 'key' = s.key);
  UPDATE atlas.source AS s SET withdrawn_at = pg_catalog.now(), current_load_id = NULL
   WHERE s.withdrawn_at IS NULL
     AND NOT EXISTS (SELECT FROM pg_catalog.jsonb_array_elements(set_open_sources.sources) AS e
                      WHERE e ->> 'key' = s.key);
  DELETE FROM atlas.open_grant AS g
   USING atlas.source_load AS l, atlas.source AS s
   WHERE g.load_id = l.id AND l.source_id = s.id AND s.withdrawn_at IS NOT NULL;
  -- One that went, or a new order, can change which source a grant counts from.
  PERFORM atlas.count_open_grants_once();
END
$function$;

-- Opens a load, and gives up any that was left open, so one that is still
-- being read elsewhere stops at its next batch and never shows in part.
CREATE FUNCTION atlas.start_open_load(source_key text)
  RETURNS uuid
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  found atlas.source%ROWTYPE;
  opened uuid;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('atlas.open_grants'));
  SELECT * INTO found FROM atlas.source AS s
   WHERE s.key = start_open_load.source_key AND s.withdrawn_at IS NULL;
  IF found.id IS NULL THEN
    RAISE EXCEPTION 'There is no such source.' USING ERRCODE = 'no_data_found';
  END IF;
  -- Waits for a batch being added, which holds the load's row.
  UPDATE atlas.source_load AS l SET abandoned_at = pg_catalog.clock_timestamp()
   WHERE l.source_id = found.id AND l.finished_at IS NULL AND l.abandoned_at IS NULL;
  DELETE FROM atlas.open_grant AS g USING atlas.source_load AS l
   WHERE g.load_id = l.id AND l.source_id = found.id AND l.finished_at IS NULL;
  INSERT INTO atlas.source_load (source_id, since) VALUES (found.id, found.since)
    RETURNING id INTO opened;
  RETURN opened;
END
$function$;

-- Adds a batch to an open load. A publisher's id seen before in the same file
-- is kept once, as first given. Returns how many were new.
CREATE FUNCTION atlas.add_open_grants(load_id uuid, rows jsonb)
  RETURNS integer
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  source uuid;
  added integer;
BEGIN
  SELECT l.source_id INTO source FROM atlas.source_load AS l
   WHERE l.id = add_open_grants.load_id AND l.finished_at IS NULL AND l.abandoned_at IS NULL
     FOR NO KEY UPDATE;
  IF source IS NULL THEN
    RAISE EXCEPTION 'Only an open load takes grants.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF pg_catalog.jsonb_typeof(add_open_grants.rows) IS DISTINCT FROM 'array'
     OR pg_catalog.jsonb_array_length(add_open_grants.rows) > 5000 THEN
    RAISE EXCEPTION 'Grants come as a list of up to 5,000.' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- The name a funder goes by is the last one read. Only a changed one is written.
  INSERT INTO atlas.open_funder AS f (ref, name)
  SELECT DISTINCT ON (r.funder_ref) r.funder_ref, r.funder_name
    FROM pg_catalog.jsonb_to_recordset(add_open_grants.rows) AS r(funder_ref text, funder_name text)
   ORDER BY r.funder_ref, r.funder_name
  ON CONFLICT (ref) DO UPDATE SET name = excluded.name WHERE f.name IS DISTINCT FROM excluded.name;
  INSERT INTO atlas.open_grant (load_id, id, grant_ref, funder_id, recipient_kind, recipient_name,
                                recipient_ref, title, description, programme, subjects, currency,
                                amount_minor, awarded_on, region_code, place_name, place_key,
                                placed_by, licence, licence_url, publisher)
  SELECT add_open_grants.load_id,
         -- The same id at every load, marked as a version 8 UUID, one that is worked out.
         pg_catalog.overlay(pg_catalog.overlay(pg_catalog.md5(source::text || '|' || r.grant_ref),
                                               '8', 13), '8', 17)::uuid,
         r.grant_ref, f.id, r.recipient_kind, r.recipient_name, r.recipient_ref, r.title,
         r.description, r.programme, r.subjects, r.currency, r.amount_minor, r.awarded_on,
         r.region_code, r.place_name, r.place_key, r.placed_by, r.licence, r.licence_url, r.publisher
    FROM pg_catalog.jsonb_to_recordset(add_open_grants.rows) AS r(
           grant_ref text, funder_ref text, recipient_kind text, recipient_name text,
           recipient_ref text, title text, description text, programme text, subjects text,
           currency text, amount_minor bigint, awarded_on date, region_code text, place_name text,
           place_key text, placed_by text, licence text, licence_url text, publisher text)
    JOIN atlas.open_funder AS f ON f.ref = r.funder_ref
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  UPDATE atlas.source_load AS l SET grants = l.grants + added WHERE l.id = add_open_grants.load_id;
  RETURN added;
END
$function$;

-- Finishes a load and shows it in place of the last. A file with fewer than
-- half the last one's grants is refused, as a file cut short looks like one,
-- unless the operator has moved the first day to keep since the last.
CREATE FUNCTION atlas.finish_open_load(load_id uuid, sha256 bytea, etag text, left_out jsonb)
  RETURNS text
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  opened atlas.source_load%ROWTYPE;
  before atlas.source_load%ROWTYPE;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('atlas.open_grants'));
  SELECT * INTO opened FROM atlas.source_load AS l
   WHERE l.id = finish_open_load.load_id AND l.finished_at IS NULL AND l.abandoned_at IS NULL
     FOR UPDATE;
  IF opened.id IS NULL THEN
    RAISE EXCEPTION 'Only an open load can be finished.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  SELECT l.* INTO before FROM atlas.source_load AS l
    JOIN atlas.source AS s ON s.current_load_id = l.id WHERE s.id = opened.source_id;
  IF opened.grants = 0
     OR (opened.grants * 2 < before.grants AND opened.since IS NOT DISTINCT FROM before.since) THEN
    UPDATE atlas.source_load AS l SET abandoned_at = pg_catalog.clock_timestamp()
     WHERE l.id = opened.id;
    DELETE FROM atlas.open_grant AS g WHERE g.load_id = opened.id;
    UPDATE atlas.source AS s SET last_checked_at = pg_catalog.now(), last_failure = 'too_few'
     WHERE s.id = opened.source_id;
    RETURN 'too_few';
  END IF;
  UPDATE atlas.source_load AS l
     SET finished_at = pg_catalog.clock_timestamp(), sha256 = finish_open_load.sha256,
         etag = finish_open_load.etag, left_out = finish_open_load.left_out
   WHERE l.id = opened.id;
  UPDATE atlas.source AS s
     SET current_load_id = opened.id, last_checked_at = pg_catalog.now(), last_failure = NULL
   WHERE s.id = opened.source_id AND s.withdrawn_at IS NULL;
  UPDATE atlas.source_load AS l SET replaced_at = pg_catalog.clock_timestamp() WHERE l.id = before.id;
  DELETE FROM atlas.open_grant AS g WHERE g.load_id = before.id;
  PERFORM atlas.count_open_grants_once();
  RETURN 'loaded';
END
$function$;

-- Counts a grant that several sources have from the first of them only.
CREATE FUNCTION atlas.count_open_grants_once()
  RETURNS void
  LANGUAGE sql
  VOLATILE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  UPDATE atlas.open_grant AS g SET counted = r.first
    FROM (SELECT o.load_id, o.id,
                 pg_catalog.row_number() OVER (PARTITION BY o.grant_ref ORDER BY s.position, s.id) = 1 AS first
            FROM atlas.open_grant AS o
            JOIN atlas.source AS s ON s.current_load_id = o.load_id) AS r
   WHERE g.load_id = r.load_id AND g.id = r.id AND g.counted IS DISTINCT FROM r.first;
END;

-- Records a check that changed nothing: the same file, or a failure. Whatever
-- an open load had gathered goes.
CREATE FUNCTION atlas.record_open_check(source_key text, failure text)
  RETURNS void
  LANGUAGE sql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  UPDATE atlas.source_load AS l SET abandoned_at = pg_catalog.clock_timestamp()
    FROM atlas.source AS s
   WHERE l.source_id = s.id AND s.key = record_open_check.source_key
     AND l.finished_at IS NULL AND l.abandoned_at IS NULL;
  DELETE FROM atlas.open_grant AS g USING atlas.source_load AS l, atlas.source AS s
   WHERE g.load_id = l.id AND l.source_id = s.id AND s.key = record_open_check.source_key
     AND l.finished_at IS NULL;
  UPDATE atlas.source AS s
     SET last_checked_at = pg_catalog.now(), last_failure = record_open_check.failure
   WHERE s.key = record_open_check.source_key;
END;

REVOKE ALL ON FUNCTION atlas.set_open_sources(jsonb), atlas.start_open_load(text),
  atlas.add_open_grants(uuid, jsonb), atlas.finish_open_load(uuid, bytea, text, jsonb),
  atlas.count_open_grants_once(), atlas.record_open_check(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION atlas.set_open_sources(jsonb), atlas.start_open_load(text),
  atlas.add_open_grants(uuid, jsonb), atlas.finish_open_load(uuid, bytea, text, jsonb),
  atlas.record_open_check(text, text) TO app_worker;
-- Called by the two functions that change what is shown, with their rights.
GRANT EXECUTE ON FUNCTION atlas.count_open_grants_once()
  TO owner_atlas_set_open_sources, owner_atlas_finish_open_load;
GRANT CREATE ON SCHEMA atlas TO
  owner_atlas_set_open_sources, owner_atlas_start_open_load, owner_atlas_add_open_grants,
  owner_atlas_finish_open_load, owner_atlas_record_open_check;
ALTER FUNCTION atlas.set_open_sources(jsonb) OWNER TO owner_atlas_set_open_sources;
ALTER FUNCTION atlas.start_open_load(text) OWNER TO owner_atlas_start_open_load;
ALTER FUNCTION atlas.add_open_grants(uuid, jsonb) OWNER TO owner_atlas_add_open_grants;
ALTER FUNCTION atlas.finish_open_load(uuid, bytea, text, jsonb) OWNER TO owner_atlas_finish_open_load;
ALTER FUNCTION atlas.record_open_check(text, text) OWNER TO owner_atlas_record_open_check;
REVOKE CREATE ON SCHEMA atlas FROM
  owner_atlas_set_open_sources, owner_atlas_start_open_load, owner_atlas_add_open_grants,
  owner_atlas_finish_open_load, owner_atlas_record_open_check;

-- One job a day reads every source in turn. Twelve hours is past what twenty
-- sources take at half an hour each. The job itself fails only when the
-- database does, so it waits ten minutes before its one more try.
DO $$
BEGIN
  PERFORM pgboss.create_queue('atlas.open_grants_refresh.dead', '{"policy": "standard"}');
  PERFORM pgboss.create_queue('atlas.open_grants_refresh',
    '{"policy": "standard", "deadLetter": "atlas.open_grants_refresh.dead", "expireInSeconds": 43200, "retryLimit": 1, "retryDelay": 600}');
  INSERT INTO app.job_queue (name, kind)
    VALUES ('atlas.open_grants_refresh.dead', 'platform'), ('atlas.open_grants_refresh', 'platform');
END
$$;
