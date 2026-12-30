-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0569, down: a history row no longer keeps the row its
-- spreadsheet shows it on. The numbers kept since the migration are lost,
-- and every row is shown as its place among the rows with something in
-- them, plus one, as before. A release that writes the line must go back
-- first, or checking a history file fails. Dropping the column takes its
-- check and the API's rights on it with it.

ALTER TABLE grants.history_row DROP COLUMN line_number;
