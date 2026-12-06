-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0129, up: undoing a merge (ADR 0025, now accepted). A merge
-- record now keeps the loser's status before the merge, and each row the
-- merge changed is kept in crm.merge_record_row: module, table, row id and
-- change code, ids and codes only. An unmerge is a record of its own, naming
-- the merge it reverses, which it may do once; it has no preview, so no
-- preview hash. A merge recorded before this migration has no rows or
-- earlier status, so it cannot be undone. Both tables stay append-only.

ALTER TABLE crm.merge_record DROP CONSTRAINT merge_record_action_check;
ALTER TABLE crm.merge_record
  ADD CONSTRAINT merge_record_action_check CHECK (action IN ('merge', 'unmerge')),
  ALTER COLUMN preview_hash DROP NOT NULL,
  ADD COLUMN loser_prior_status text
    CONSTRAINT merge_record_loser_prior_status CHECK (loser_prior_status IN ('active', 'archived')),
  ADD COLUMN reverses_id uuid,
  ADD CONSTRAINT merge_record_reverses
    FOREIGN KEY (tenant_id, reverses_id) REFERENCES crm.merge_record (tenant_id, id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT merge_record_action_shape CHECK (
    (action = 'merge' AND reverses_id IS NULL AND preview_hash IS NOT NULL)
    OR (action = 'unmerge' AND reverses_id IS NOT NULL AND preview_hash IS NULL
        AND loser_prior_status IS NULL));
CREATE UNIQUE INDEX merge_record_reversed_once
  ON crm.merge_record (tenant_id, reverses_id) WHERE reverses_id IS NOT NULL;
GRANT INSERT (loser_prior_status, reverses_id) ON crm.merge_record TO app_api;
-- A subject access export lists a merge record's columns (migration 0115).
GRANT SELECT (loser_prior_status, reverses_id) ON crm.merge_record TO app_worker;

CREATE TABLE crm.merge_record_row (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merge_record_id uuid NOT NULL,
  module text NOT NULL CHECK (module IN (
    'party', 'grants', 'crm', 'assure', 'forms', 'privacy', 'insight', 'impact')),
  table_name text NOT NULL CHECK (table_name ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  -- Another module's row: no foreign key across modules (ADR 0016), so the
  -- unmerge checks each one before it acts.
  row_id uuid NOT NULL,
  change text NOT NULL CHECK (change IN (
    'repointed', 'link_added', 'link_ended', 'verification_moved', 'merged_into_moved')),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, merge_record_id, table_name, row_id, change),
  FOREIGN KEY (tenant_id, merge_record_id) REFERENCES crm.merge_record (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('crm.merge_record_row');
SELECT app.deny_command('crm.merge_record_row', 'UPDATE');
SELECT app.deny_command('crm.merge_record_row', 'DELETE');
GRANT SELECT, INSERT (tenant_id, merge_record_id, module, table_name, row_id, change)
   ON crm.merge_record_row TO app_api;
