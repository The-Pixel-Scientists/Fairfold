-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0128, up: ADR 0031's loader for the reference lists,
-- assure.load_reference_list(source, published_on, sha256, rows), the one
-- writer of assure.reference_list and assure.sanctions_entry. It is
-- executable by app_worker only, for the daily download job, and owned by a
-- NOLOGIN role that owns nothing else, made by the roles script (version 8).
--
-- For a file whose hash is the current version's, it only records that the
-- list was checked. Otherwise, in the caller's transaction, it supersedes the
-- current version and its entries, stores the new version with its rows,
-- and deletes the entries of versions superseded more than 90 days ago. It
-- never deletes a version's row: runs, matches and lookups cite them. One
-- load at a time per source, under a transaction lock. Only the UK sanctions
-- list loads here yet; the register downloads come later.

CREATE FUNCTION assure.load_reference_list(
  source text,
  published_on date,
  sha256 bytea,
  rows jsonb
)
  RETURNS void
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  current_id uuid;
  current_sha256 bytea;
  new_id uuid;
BEGIN
  IF load_reference_list.source IS DISTINCT FROM 'uk_sanctions_list' THEN
    RAISE EXCEPTION 'Only the UK sanctions list loads here.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF load_reference_list.sha256 IS NULL OR octet_length(load_reference_list.sha256) <> 32 THEN
    RAISE EXCEPTION 'A list version needs its SHA-256 hash.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('assure.load_reference_list:' || load_reference_list.source));

  SELECT l.id, l.sha256 INTO current_id, current_sha256
    FROM assure.reference_list l
   WHERE l.source = load_reference_list.source AND l.superseded_at IS NULL;
  IF current_sha256 = load_reference_list.sha256 THEN
    UPDATE assure.reference_list l SET last_checked_at = pg_catalog.now() WHERE l.id = current_id;
    RETURN;
  END IF;

  IF load_reference_list.published_on IS NULL
     OR load_reference_list.rows IS NULL
     OR pg_catalog.jsonb_typeof(load_reference_list.rows) <> 'array' THEN
    RAISE EXCEPTION 'A new list version needs its publication date and its rows.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF current_id IS NOT NULL THEN
    UPDATE assure.reference_list l SET superseded_at = pg_catalog.now() WHERE l.id = current_id;
    UPDATE assure.sanctions_entry e SET superseded_at = pg_catalog.now()
     WHERE e.list_id = current_id;
  END IF;

  INSERT INTO assure.reference_list (source, published_on, sha256, row_count)
    VALUES (load_reference_list.source, load_reference_list.published_on,
            load_reference_list.sha256, pg_catalog.jsonb_array_length(load_reference_list.rows))
    RETURNING id INTO new_id;
  INSERT INTO assure.sanctions_entry (list_id, designation_id, entry_kind, name_type, name,
                                      normalised_name, regime, designated_on, dates_of_birth,
                                      nationalities, country)
  SELECT new_id, r.designation_id, r.entry_kind, r.name_type, r.name, r.normalised_name,
         r.regime, r.designated_on, COALESCE(r.dates_of_birth, '{}'),
         COALESCE(r.nationalities, '{}'), r.country
    FROM pg_catalog.jsonb_to_recordset(load_reference_list.rows) AS r(
      designation_id text, entry_kind text, name_type text, name text, normalised_name text,
      regime text, designated_on date, dates_of_birth text[], nationalities text[], country text);

  DELETE FROM assure.sanctions_entry e
   USING assure.reference_list l
   WHERE e.list_id = l.id AND l.source = load_reference_list.source
     AND l.superseded_at < pg_catalog.now() - interval '90 days';
END
$function$;

-- The owner reads and writes the two tables through policies of its own;
-- 0053's restrictive denials name the app roles only.
CREATE POLICY loader_select ON assure.reference_list FOR SELECT
  TO owner_assure_load_reference_list USING (true);
CREATE POLICY loader_insert ON assure.reference_list FOR INSERT
  TO owner_assure_load_reference_list WITH CHECK (true);
CREATE POLICY loader_update ON assure.reference_list FOR UPDATE
  TO owner_assure_load_reference_list USING (true) WITH CHECK (true);
CREATE POLICY loader_select ON assure.sanctions_entry FOR SELECT
  TO owner_assure_load_reference_list USING (true);
CREATE POLICY loader_insert ON assure.sanctions_entry FOR INSERT
  TO owner_assure_load_reference_list WITH CHECK (true);
CREATE POLICY loader_update ON assure.sanctions_entry FOR UPDATE
  TO owner_assure_load_reference_list USING (true) WITH CHECK (true);
CREATE POLICY loader_delete ON assure.sanctions_entry FOR DELETE
  TO owner_assure_load_reference_list USING (true);

GRANT USAGE ON SCHEMA assure TO owner_assure_load_reference_list;
GRANT SELECT (id, source, sha256, superseded_at),
      INSERT (source, published_on, sha256, row_count),
      UPDATE (last_checked_at, superseded_at)
   ON assure.reference_list TO owner_assure_load_reference_list;
GRANT SELECT (list_id),
      INSERT (list_id, designation_id, entry_kind, name_type, name, normalised_name, regime,
              designated_on, dates_of_birth, nationalities, country),
      UPDATE (superseded_at),
      DELETE
   ON assure.sanctions_entry TO owner_assure_load_reference_list;

REVOKE ALL ON FUNCTION assure.load_reference_list(text, date, bytea, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION assure.load_reference_list(text, date, bytea, jsonb) TO app_worker;
GRANT CREATE ON SCHEMA assure TO owner_assure_load_reference_list;
ALTER FUNCTION assure.load_reference_list(text, date, bytea, jsonb)
  OWNER TO owner_assure_load_reference_list;
REVOKE CREATE ON SCHEMA assure FROM owner_assure_load_reference_list;
