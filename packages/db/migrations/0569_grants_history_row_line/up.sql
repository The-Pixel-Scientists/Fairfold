-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0569, up: a row of a grant history import keeps the row its
-- spreadsheet shows it on (#764).
--
-- A history file is read in the browser, which sends each row with its
-- place among the rows that have something in them (row_number, the key an
-- import finds its rows by). The page showed that number plus one for the
-- headings, which is the spreadsheet's own row only where no blank row
-- comes above it: every blank row put the number one lower, so "row 41 has
-- a problem" pointed a person at the wrong row of their file once the
-- page was opened again without the file in hand.
--
-- line_number is the row the spreadsheet shows: the headings are row 1 and
-- blank rows are counted. It sits beside the key, which is left exactly as
-- it is, so an import begun before this release still finds its rows.
--
-- Rows already kept have no line and stay NULL: nothing can work it out
-- afterwards, because the file is not stored. They are shown as before
-- (row_number plus one). A row checked again from its file gains its line,
-- unless it is loaded: a loaded row never changes (migration 0292). The
-- column is added with no default, so no row is rewritten and a large
-- table is not held for long.

ALTER TABLE grants.history_row
  ADD COLUMN line_number integer
  CONSTRAINT history_row_line_number CHECK (line_number IS NULL OR line_number >= 2);

GRANT INSERT (line_number), UPDATE (line_number) ON grants.history_row TO app_api;
