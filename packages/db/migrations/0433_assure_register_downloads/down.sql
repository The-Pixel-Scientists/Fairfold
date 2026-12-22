-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0433, down: no register entries, and the loader takes the UK
-- sanctions list alone, as migration 0128 left it. The versions already
-- loaded stay in assure.reference_list, because lookups cite them.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('assure.register_refresh', 'assure.register_refresh.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The register download queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('assure.register_refresh', 'assure.register_refresh.dead');
SELECT pgboss.delete_queue('assure.register_refresh');
SELECT pgboss.delete_queue('assure.register_refresh.dead');

GRANT CREATE ON SCHEMA assure TO owner_assure_load_reference_list;
SET LOCAL ROLE owner_assure_load_reference_list;
-- With their entries gone these versions are no longer current, so the same
-- file loads whole if this migration is run again.
UPDATE assure.reference_list SET superseded_at = pg_catalog.now()
 WHERE source IN ('oscr_register', 'ccni_register') AND superseded_at IS NULL;
CREATE OR REPLACE FUNCTION assure.load_reference_list(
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
RESET ROLE;
REVOKE CREATE ON SCHEMA assure FROM owner_assure_load_reference_list;

DROP TABLE assure.register_entry;
