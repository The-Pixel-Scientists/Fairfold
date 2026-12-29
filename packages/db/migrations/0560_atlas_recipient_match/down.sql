-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0560, down: published grants lose the numbers and name they were
-- matched by. It refuses while a workspace has said who a recipient is, even
-- in a row that row-level security hides from migrator: checking a constraint
-- reads every row, and a count would not.

DO $refuse$
BEGIN
  ALTER TABLE atlas.recipient_match ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0560 cannot be rolled back while anyone has said which published grants are an organisation''s: their answers would be lost with the table.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;
DROP TABLE atlas.recipient_match;

GRANT CREATE ON SCHEMA atlas TO owner_atlas_add_open_grants;
SET LOCAL ROLE owner_atlas_add_open_grants;
CREATE OR REPLACE FUNCTION atlas.add_open_grants(load_id uuid, rows jsonb)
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
RESET ROLE;
REVOKE CREATE ON SCHEMA atlas FROM owner_atlas_add_open_grants;

ALTER TABLE atlas.open_grant
  DROP COLUMN recipient_charity,
  DROP COLUMN recipient_company,
  DROP COLUMN recipient_key;
