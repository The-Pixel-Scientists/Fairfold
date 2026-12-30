-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0560, up: who else funds an organisation (issue 877, ADR 0132).
--
-- A published grant keeps its recipient's charity number and company number,
-- each as its register writes it, and its name with case, punctuation and
-- endings such as "Limited" taken off. Publishers give the two numbers in
-- fields of their own, which were not read before, and write the same number
-- in more than one way in the id. Row-level security lets an index serve only
-- a plain comparison of a stored column, so what is compared is stored.
--
-- atlas.recipient_match is a tenant's own: whether somebody it publishes
-- under another number, or none, is an organisation in its records. A name
-- alone never counts as a match until a person has said so here.

ALTER TABLE atlas.open_grant
  -- With its register in front, as in GB-CHC-1234567.
  ADD COLUMN recipient_charity text
    CHECK (recipient_charity ~ '^GB-(CHC-[0-9]{6,7}|SC-SC[0-9]{6}|NIC-[0-9]{6})$'),
  ADD COLUMN recipient_company text CHECK (recipient_company ~ '^GB-COH-[A-Z0-9]{8}$'),
  ADD COLUMN recipient_key text
    CHECK (char_length(recipient_key) BETWEEN 1 AND 300 AND recipient_key !~ '[[:cntrl:]]'),
  ADD CONSTRAINT open_grant_individual_numbers CHECK (recipient_kind = 'organisation'
    OR (recipient_charity IS NULL AND recipient_company IS NULL AND recipient_key IS NULL));
CREATE INDEX open_grant_recipient_charity ON atlas.open_grant (recipient_charity)
  WHERE recipient_charity IS NOT NULL;
CREATE INDEX open_grant_recipient_company ON atlas.open_grant (recipient_company)
  WHERE recipient_company IS NOT NULL;
CREATE INDEX open_grant_recipient_key ON atlas.open_grant (recipient_key)
  WHERE recipient_key IS NOT NULL;
GRANT INSERT (recipient_charity, recipient_company, recipient_key)
   ON atlas.open_grant TO owner_atlas_add_open_grants;

-- As in migration 0439, with the three new columns.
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
                                placed_by, licence, licence_url, publisher,
                                recipient_charity, recipient_company, recipient_key)
  SELECT add_open_grants.load_id,
         -- The same id at every load, marked as a version 8 UUID, one that is worked out.
         pg_catalog.overlay(pg_catalog.overlay(pg_catalog.md5(source::text || '|' || r.grant_ref),
                                               '8', 13), '8', 17)::uuid,
         r.grant_ref, f.id, r.recipient_kind, r.recipient_name, r.recipient_ref, r.title,
         r.description, r.programme, r.subjects, r.currency, r.amount_minor, r.awarded_on,
         r.region_code, r.place_name, r.place_key, r.placed_by, r.licence, r.licence_url, r.publisher,
         r.recipient_charity, r.recipient_company, r.recipient_key
    FROM pg_catalog.jsonb_to_recordset(add_open_grants.rows) AS r(
           grant_ref text, funder_ref text, recipient_kind text, recipient_name text,
           recipient_ref text, title text, description text, programme text, subjects text,
           currency text, amount_minor bigint, awarded_on date, region_code text, place_name text,
           place_key text, placed_by text, licence text, licence_url text, publisher text,
           recipient_charity text, recipient_company text, recipient_key text)
    JOIN atlas.open_funder AS f ON f.ref = r.funder_ref
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  UPDATE atlas.source_load AS l SET grants = l.grants + added WHERE l.id = add_open_grants.load_id;
  RETURN added;
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA atlas FROM owner_atlas_add_open_grants;

-- Grants loaded before today have none of the three, so every source is read
-- again in full the next morning, whether or not its file has changed.
SET LOCAL ROLE owner_atlas_set_open_sources;
UPDATE atlas.source_load SET etag = NULL WHERE etag IS NOT NULL;
RESET ROLE;

CREATE TABLE atlas.recipient_match (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  -- Who the open data names: by the id it was published under, by its name
  -- as open_grant.recipient_key writes it, or by both, where the id is one a
  -- publisher made up and another could have used too.
  recipient_ref text CHECK (char_length(recipient_ref) BETWEEN 1 AND 200 AND recipient_ref !~ '[[:cntrl:]]'),
  recipient_key text CHECK (char_length(recipient_key) BETWEEN 1 AND 300 AND recipient_key !~ '[[:cntrl:]]'),
  -- The name as it was published, to show beside the answer.
  recipient_name text NOT NULL
    CHECK (char_length(recipient_name) BETWEEN 1 AND 300 AND recipient_name !~ '[[:cntrl:]]'),
  -- Whether they are this organisation. False keeps it from being suggested again.
  same boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT recipient_match_named CHECK (recipient_ref IS NOT NULL OR recipient_key IS NOT NULL),
  CONSTRAINT recipient_match_once
    UNIQUE NULLS NOT DISTINCT (tenant_id, organisation_id, recipient_ref, recipient_key),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, organisation_id) REFERENCES party.organisation (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('atlas.recipient_match');
CREATE TRIGGER set_created_at BEFORE INSERT ON atlas.recipient_match
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON atlas.recipient_match
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id ON atlas.recipient_match
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, organisation_id, recipient_ref, recipient_key, recipient_name, same,
              created_by, updated_by),
      UPDATE (organisation_id, same, updated_by)
   ON atlas.recipient_match TO app_api;
