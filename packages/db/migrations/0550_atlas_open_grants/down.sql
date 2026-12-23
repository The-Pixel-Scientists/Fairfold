-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0550, down: remove the open grants data. It is a copy of what
-- others publish, so nothing is lost that the next load would not bring
-- back. It stops while a load is queued or running.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('atlas.open_grants_refresh', 'atlas.open_grants_refresh.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The open grants queue holds jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue WHERE name IN ('atlas.open_grants_refresh', 'atlas.open_grants_refresh.dead');
SELECT pgboss.delete_queue('atlas.open_grants_refresh');
SELECT pgboss.delete_queue('atlas.open_grants_refresh.dead');

SET LOCAL ROLE owner_atlas_record_open_check;
DROP FUNCTION atlas.record_open_check(text, text);
SET LOCAL ROLE owner_atlas_finish_open_load;
DROP FUNCTION atlas.finish_open_load(uuid, bytea, text, jsonb);
SET LOCAL ROLE owner_atlas_add_open_grants;
DROP FUNCTION atlas.add_open_grants(uuid, jsonb);
SET LOCAL ROLE owner_atlas_start_open_load;
DROP FUNCTION atlas.start_open_load(text);
SET LOCAL ROLE owner_atlas_set_open_sources;
DROP FUNCTION atlas.set_open_sources(jsonb);
RESET ROLE;
DROP FUNCTION atlas.count_open_grants_once();

DROP TABLE atlas.open_grant;
DROP TABLE atlas.open_funder;
ALTER TABLE atlas.source DROP CONSTRAINT source_current_load;
DROP TABLE atlas.source_load;
DROP TABLE atlas.source;
DROP SCHEMA atlas;
