-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0406, up: the Scottish and Northern Irish charity registers
-- (ADR 0031, "Reference lists"). Each is a file its regulator publishes,
-- the same for every tenant, so it is held once per deployment as the
-- sanctions list is, and a lookup copies one row into the tenant's snapshot.
--
-- assure.register_entry holds one row per charity of a register's current
-- version: its number, name, status, dates and latest figures. It leaves out
-- the address, which can be a trustee's home, and everything else the files
-- carry. App roles read it only.
--
-- assure.load_reference_list() now loads these two sources as well, in the
-- same way: one current version at a time, whole or not at all. A replaced
-- version's entries go at once, because snapshots copy what they need and
-- cite the version's row, which stays.

CREATE TABLE assure.register_entry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list_id uuid NOT NULL REFERENCES assure.reference_list (id) ON DELETE RESTRICT,
  scheme text NOT NULL,
  identifier text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 300 AND name !~ '[[:cntrl:]]'),
  status text NOT NULL CHECK (status IN ('registered', 'removed')),
  registered_on date,
  removed_on date,
  accounts_period_end date,
  income_minor bigint CHECK (income_minor >= 0),
  expenditure_minor bigint CHECK (expenditure_minor >= 0),
  -- Both regulators take accounts in pounds (D18: money names its currency).
  currency char(3) NOT NULL DEFAULT 'GBP' CHECK (currency = 'GBP'),
  UNIQUE (list_id, identifier),
  CONSTRAINT register_entry_identifier CHECK (CASE scheme
    WHEN 'GB-SC' THEN identifier ~ '^SC[0-9]{6}$'
    WHEN 'GB-NIC' THEN identifier ~ '^1[0-9]{5}$'
    ELSE false
  END),
  CONSTRAINT register_entry_removed CHECK (removed_on IS NULL OR status = 'removed'),
  CONSTRAINT register_entry_accounts CHECK (
    accounts_period_end IS NOT NULL OR num_nonnulls(income_minor, expenditure_minor) = 0)
);

ALTER TABLE assure.register_entry ENABLE ROW LEVEL SECURITY;
ALTER TABLE assure.register_entry FORCE ROW LEVEL SECURITY;
CREATE POLICY reader_select ON assure.register_entry FOR SELECT TO app_api, app_worker
  USING (true);
SELECT app.deny_command('assure.register_entry', c)
  FROM unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS c;
GRANT SELECT ON assure.register_entry TO app_api, app_worker;

CREATE POLICY loader_select ON assure.register_entry FOR SELECT
  TO owner_assure_load_reference_list USING (true);
CREATE POLICY loader_insert ON assure.register_entry FOR INSERT
  TO owner_assure_load_reference_list WITH CHECK (true);
CREATE POLICY loader_delete ON assure.register_entry FOR DELETE
  TO owner_assure_load_reference_list USING (true);
GRANT SELECT (list_id),
      INSERT (list_id, scheme, identifier, name, status, registered_on, removed_on,
              accounts_period_end, income_minor, expenditure_minor),
      DELETE
   ON assure.register_entry TO owner_assure_load_reference_list;

-- Replaced as its owner (ADR 0023), so its owner and EXECUTE grants stay as
-- they are; the owner holds CREATE on the schema only for the replacement.
GRANT CREATE ON SCHEMA assure TO owner_assure_load_reference_list;
SET LOCAL ROLE owner_assure_load_reference_list;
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
  IF load_reference_list.source IS NULL
     OR load_reference_list.source NOT IN ('uk_sanctions_list', 'oscr_register', 'ccni_register') THEN
    RAISE EXCEPTION 'This is not one of the reference lists.'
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
  IF load_reference_list.source <> 'uk_sanctions_list' THEN
    INSERT INTO assure.register_entry (list_id, scheme, identifier, name, status, registered_on,
                                       removed_on, accounts_period_end, income_minor,
                                       expenditure_minor)
    SELECT new_id,
           CASE load_reference_list.source WHEN 'oscr_register' THEN 'GB-SC' ELSE 'GB-NIC' END,
           r.identifier, r.name, r.status, r.registered_on, r.removed_on, r.accounts_period_end,
           r.income_minor, r.expenditure_minor
      FROM pg_catalog.jsonb_to_recordset(load_reference_list.rows) AS r(
        identifier text, name text, status text, registered_on date, removed_on date,
        accounts_period_end date, income_minor bigint, expenditure_minor bigint);
    -- A lookup copies the row it found, so nothing cites a replaced entry.
    DELETE FROM assure.register_entry e WHERE e.list_id = current_id;
    RETURN;
  END IF;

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

-- One download job a day for the deployment, as for the sanctions list.
SELECT pgboss.create_queue('assure.register_refresh.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('assure.register_refresh',
  '{"policy": "standard", "deadLetter": "assure.register_refresh.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('assure.register_refresh.dead', 'platform'), ('assure.register_refresh', 'platform');
