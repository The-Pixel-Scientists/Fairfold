-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0445, down: a row already in Fairfold has a problem again. The
-- records stay as they are.

ALTER TABLE grants.history_row NO FORCE ROW LEVEL SECURITY;
UPDATE grants.history_row
   SET state = 'problem', problems = '[{"field": "reference", "code": "taken"}]'
 WHERE state = 'known';
ALTER TABLE grants.history_row FORCE ROW LEVEL SECURITY;
ALTER TABLE grants.history_row DROP CONSTRAINT history_row_state;
ALTER TABLE grants.history_row ADD CONSTRAINT history_row_state
  CHECK (state IN ('ready', 'problem', 'loaded'));
