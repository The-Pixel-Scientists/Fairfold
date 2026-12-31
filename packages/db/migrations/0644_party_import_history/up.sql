-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0644, up: value history says which changes an import made
-- (issue 1184), so a correction by hand can be told from a file's value, both
-- in the history and when the same file is brought in again.
--
-- Like client_id (0453), the default reads the transaction's own setting,
-- which party's import sets around its changes, and no role may write the
-- column. A row from before this migration stays null: nobody can say.

ALTER TABLE party.value_history ADD COLUMN by_import boolean;
ALTER TABLE party.value_history ALTER COLUMN by_import
  SET DEFAULT coalesce(current_setting('app.party_import', true), '') = 'on';
-- A subject access export holds every column of the history (migration 0044).
GRANT SELECT (by_import) ON party.value_history TO app_worker;
