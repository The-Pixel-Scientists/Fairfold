-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0129, down: drops the merge record's rows and the unmerge
-- columns. Unmerge records are deleted first, since the earlier check allows
-- only merges.

DROP TABLE crm.merge_record_row;
DELETE FROM crm.merge_record WHERE action = 'unmerge';
DROP INDEX crm.merge_record_reversed_once;
ALTER TABLE crm.merge_record
  DROP CONSTRAINT merge_record_action_shape,
  DROP CONSTRAINT merge_record_reverses,
  DROP COLUMN reverses_id,
  DROP COLUMN loser_prior_status,
  ALTER COLUMN preview_hash SET NOT NULL,
  DROP CONSTRAINT merge_record_action_check,
  ADD CONSTRAINT merge_record_action_check CHECK (action IN ('merge'));
