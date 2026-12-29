-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0559, up: a row of a CRM import may sit as far down its file as
-- the reader lets a file run (#863).
--
-- A row is kept under the number of its row in the file, so that "row 41
-- has a problem" is row 41 of the spreadsheet. Since v1.2 the empty rows a
-- spreadsheet saves among or under its records no longer count towards the
-- 5,000 row limit, but they still move the records below them down the
-- file. The check on row_number still stopped at 5,001 (5,000 rows and a
-- row of headings), so a file with its headings, one empty row and 5,000
-- records was read, and then failed as its last row was kept: the import
-- stayed "queued" with nothing said.
--
-- The reader holds at most four rows, empty ones included, for each row a
-- file may have: 5,001 times 4 is 20,004, and it refuses a longer file in
-- words. The check now ends where the reader does. No row is changed, and
-- every row already kept passes the wider check.

ALTER TABLE crm.import_row
  DROP CONSTRAINT import_row_row_number_check,
  ADD CONSTRAINT import_row_row_number_check CHECK (row_number BETWEEN 1 AND 20004);
