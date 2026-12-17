-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0294 (#214, ADR 0061): warehouse feeds. A feed sends the
-- warehouse's star-schema tables to a funder's own BigQuery dataset or
-- PostgreSQL database, hourly or daily, and each run is kept with what it
-- sent or why it failed.
--
-- A feed's credential is sealed by the API (AES-256-GCM under the server's
-- warehouse secret, bound to the tenant and feed) and kept with the key's
-- version; a BigQuery feed that uses the server's own Google Cloud identity
-- keeps none. Archiving a feed wipes its credential.
--
-- A run that worked records the last change number it sent, the feed's
-- generation and the model version. The next run sends what changed after
-- that number, unless the destination (generation) or the model changed
-- since, when it sends everything again. So the worker never changes a feed.
--
-- The worker builds the tables as app_warehouse (roles script version 9): a
-- NOLOGIN role that may read the tables the shared model is built from and
-- nothing else, which app_worker holds only after SET LOCAL ROLE. app_worker
-- keeps its narrow rights; it never reads these tables itself.

DO $check$
DECLARE
  bad text;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'app_warehouse') THEN
    RAISE EXCEPTION 'Role app_warehouse does not exist. Run roles script version 9 or later before migration 0294.';
  END IF;

  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'app_warehouse'
             AND (rolcanlogin OR rolbypassrls OR rolsuper OR rolcreaterole
                  OR rolcreatedb OR rolreplication)) THEN
    RAISE EXCEPTION 'Role app_warehouse must be NOLOGIN NOBYPASSRLS NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION.';
  END IF;

  IF NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members
                 WHERE roleid = 'app_warehouse'::regrole AND member = 'app_worker'::regrole
                   AND set_option AND NOT inherit_option AND NOT admin_option) THEN
    RAISE EXCEPTION 'app_worker must be a member of app_warehouse WITH INHERIT FALSE, SET TRUE, ADMIN FALSE.';
  END IF;

  SELECT string_agg(format('%s in %s', member::regrole, roleid::regrole), ', ') INTO bad
  FROM pg_catalog.pg_auth_members
  WHERE member = 'app_warehouse'::regrole
     OR (roleid = 'app_warehouse'::regrole
         AND (inherit_option
              OR (member = 'app_worker'::regrole AND admin_option)
              OR (member <> 'app_worker'::regrole AND set_option)));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Role app_warehouse has a membership the roles script does not allow: %.', bad;
  END IF;
END
$check$;

CREATE TABLE app.warehouse_feed (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CONSTRAINT warehouse_feed_name CHECK (length(name) BETWEEN 1 AND 120),
  kind text NOT NULL CONSTRAINT warehouse_feed_kind CHECK (kind IN ('bigquery', 'postgres')),
  -- Where it sends: a BigQuery project and dataset, or a PostgreSQL host,
  -- port, database, schema, user and TLS setting. Never a credential.
  target jsonb NOT NULL CONSTRAINT warehouse_feed_target
    CHECK (jsonb_typeof(target) = 'object' AND octet_length(target::text) <= 4096),
  credential text NOT NULL CONSTRAINT warehouse_feed_credential
    CHECK ((kind = 'bigquery' AND credential IN ('key', 'hosting'))
           OR (kind = 'postgres' AND credential = 'password')),
  sealed_credential bytea CONSTRAINT warehouse_feed_sealed
    CHECK (sealed_credential IS NULL OR octet_length(sealed_credential) BETWEEN 29 AND 20000),
  key_version smallint CONSTRAINT warehouse_feed_key_version CHECK (key_version BETWEEN 1 AND 255),
  schedule text NOT NULL CONSTRAINT warehouse_feed_schedule
    CHECK (schedule IN ('hourly', 'daily', 'paused')),
  -- Counts each change of destination, so the next run sends everything.
  generation integer NOT NULL DEFAULT 1 CONSTRAINT warehouse_feed_generation CHECK (generation >= 1),
  archived_at timestamptz,
  archived_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  CONSTRAINT warehouse_feed_sealed_key CHECK ((sealed_credential IS NULL) = (key_version IS NULL)),
  -- A live feed with a key or password holds it; an archived one holds none.
  CONSTRAINT warehouse_feed_holds CHECK (
    CASE WHEN archived_at IS NOT NULL THEN sealed_credential IS NULL
         ELSE (credential = 'hosting') = (sealed_credential IS NULL) END),
  CONSTRAINT warehouse_feed_archived CHECK ((archived_at IS NULL) = (archived_by IS NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, archived_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('app.warehouse_feed');
-- Runs name their feed, so a feed is archived, never deleted.
DROP POLICY tenant_delete ON app.warehouse_feed;
CREATE POLICY deny_delete ON app.warehouse_feed AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
CREATE INDEX warehouse_feed_created_by ON app.warehouse_feed (tenant_id, created_by);
CREATE INDEX warehouse_feed_updated_by ON app.warehouse_feed (tenant_id, updated_by);
CREATE INDEX warehouse_feed_archived_by ON app.warehouse_feed (tenant_id, archived_by)
  WHERE archived_by IS NOT NULL;
CREATE TRIGGER set_created_at BEFORE INSERT ON app.warehouse_feed
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON app.warehouse_feed
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TABLE app.warehouse_run (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feed_id uuid NOT NULL,
  reason text NOT NULL CONSTRAINT warehouse_run_reason CHECK (reason IN ('schedule', 'manual')),
  requested_by uuid,
  requested_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'waiting'
    CONSTRAINT warehouse_run_status CHECK (status IN ('waiting', 'succeeded', 'failed')),
  finished_at timestamptz,
  -- What a run that worked sent: row versions, whether every table went
  -- whole, the change numbers it covered, the feed's generation and the
  -- model version it was built to.
  row_count integer CONSTRAINT warehouse_run_rows CHECK (row_count >= 0),
  whole boolean,
  sent_from bigint CONSTRAINT warehouse_run_from CHECK (sent_from >= 0),
  sent_through bigint CONSTRAINT warehouse_run_through CHECK (sent_through >= sent_from),
  generation integer CONSTRAINT warehouse_run_generation CHECK (generation >= 1),
  model_version integer CONSTRAINT warehouse_run_model CHECK (model_version >= 1),
  -- Why a run failed, as one of packages/domain's feedProblems codes.
  problem text CONSTRAINT warehouse_run_problem CHECK (problem ~ '^[a-z_]{1,40}$'),
  CONSTRAINT warehouse_run_requested CHECK ((reason = 'manual') = (requested_by IS NOT NULL)),
  CONSTRAINT warehouse_run_finished CHECK ((status = 'waiting') = (finished_at IS NULL)),
  CONSTRAINT warehouse_run_failed CHECK ((status = 'failed') = (problem IS NOT NULL)),
  CONSTRAINT warehouse_run_sent CHECK (
    (status = 'succeeded') = (row_count IS NOT NULL AND whole IS NOT NULL AND sent_from IS NOT NULL
                              AND sent_through IS NOT NULL AND generation IS NOT NULL
                              AND model_version IS NOT NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, feed_id) REFERENCES app.warehouse_feed (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, requested_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('app.warehouse_run');
DROP POLICY tenant_delete ON app.warehouse_run;
CREATE POLICY deny_delete ON app.warehouse_run AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
-- One run waits for a feed at a time.
CREATE UNIQUE INDEX warehouse_run_waiting ON app.warehouse_run (tenant_id, feed_id)
  WHERE status = 'waiting';
CREATE INDEX warehouse_run_feed ON app.warehouse_run (tenant_id, feed_id, requested_at DESC);
CREATE INDEX warehouse_run_requested_by ON app.warehouse_run (tenant_id, requested_by)
  WHERE requested_by IS NOT NULL;

-- A run is finished once: after that it is a record and never changes.
CREATE FUNCTION app.keep_warehouse_run()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'waiting' THEN
    RAISE EXCEPTION 'A finished warehouse run cannot change.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_warehouse_run BEFORE UPDATE ON app.warehouse_run
  FOR EACH ROW EXECUTE FUNCTION app.keep_warehouse_run();

-- The API sets feeds up and asks for runs. It never reads a sealed credential
-- back. It names a new feed's id itself, since the seal is bound to it.
GRANT SELECT (tenant_id, id, name, kind, target, credential, key_version, schedule, generation,
              archived_at, archived_by, created_at, created_by, updated_at, updated_by),
  INSERT (tenant_id, id, name, kind, target, credential, sealed_credential, key_version, schedule,
          created_by, updated_by),
  UPDATE (name, target, credential, sealed_credential, key_version, schedule, generation,
          archived_at, archived_by, updated_by)
  ON app.warehouse_feed TO app_api;
GRANT SELECT, INSERT (tenant_id, feed_id, reason, requested_by) ON app.warehouse_run TO app_api;

-- The worker reads a feed whole, to send, and makes and finishes runs.
GRANT SELECT ON app.warehouse_feed TO app_worker;
GRANT SELECT, INSERT (tenant_id, feed_id, reason),
  UPDATE (status, finished_at, row_count, whole, sent_from, sent_through, generation,
          model_version, problem)
  ON app.warehouse_run TO app_worker;

-- What the shared model is built from, for app_warehouse to read and nothing more.
GRANT USAGE ON SCHEMA app, party, grants, forms, impact, finance TO app_warehouse;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO app_warehouse;
-- The tenant's calendar settings and which tools it has on, which the model reads.
GRANT SELECT (id, timezone, fiscal_year_start_month) ON app.tenant TO app_warehouse;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module TO app_warehouse;
GRANT SELECT ON
  party.party, party.organisation, party.organisation_identifier, party.person,
  grants.programme, grants.round, grants.application, grants.application_country,
  grants.assignment, grants.score, grants.rubric_criterion, grants.decision,
  grants.budget_line, grants.payment, grants.agreement, grants.award_condition,
  grants.variation, grants.closeout,
  forms.form, forms.form_version, forms.response,
  impact.framework, impact.outcome, impact.indicator, impact.target, impact.result,
  finance.payment_request, finance.payment_run, finance.payment_run_item
  TO app_warehouse;

SELECT pgboss.create_queue('platform.warehouse_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.warehouse_fan_out',
  '{"policy": "standard", "deadLetter": "platform.warehouse_fan_out.dead"}');
SELECT pgboss.create_queue('platform.warehouse_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.warehouse_scan',
  '{"policy": "standard", "deadLetter": "platform.warehouse_scan.dead"}');
SELECT pgboss.create_queue('platform.warehouse_feed.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.warehouse_feed',
  '{"policy": "standard", "deadLetter": "platform.warehouse_feed.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.warehouse_fan_out.dead', 'platform'), ('platform.warehouse_fan_out', 'platform'),
         ('platform.warehouse_scan.dead', 'tenant'), ('platform.warehouse_scan', 'tenant'),
         ('platform.warehouse_feed.dead', 'tenant'), ('platform.warehouse_feed', 'tenant');
