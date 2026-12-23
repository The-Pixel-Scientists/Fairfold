-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0440, down: remove what workspaces added to the Funding Map. It
-- refuses while any of it is kept, even a row that row-level security hides
-- from migrator: checking a constraint reads every row, and a count would not.

DO $refuse$
BEGIN
  ALTER TABLE atlas.setting ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE atlas.theme ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE atlas.place_choice ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE atlas.gap_stage ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE atlas.saved_view ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0440 cannot be rolled back while Funding Map themes, gaps or settings are kept: they would be lost with the tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

REVOKE USAGE ON SCHEMA atlas FROM app_warehouse;
DROP FUNCTION atlas.size_of(bigint, bigint[]);
DROP FUNCTION atlas.year_of(date, integer);
DROP FUNCTION atlas.themes_of(text[]);
DROP FUNCTION atlas.theme_query(text[]);
DROP TABLE atlas.saved_view;
DROP TABLE atlas.gap_note;
DROP TABLE atlas.gap;
DROP TABLE atlas.gap_stage;
DROP TABLE atlas.place_choice;
DROP TABLE atlas.theme;
DROP TABLE atlas.setting;
