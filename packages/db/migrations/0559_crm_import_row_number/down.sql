-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0559, down: the check on a CRM import row's number ends at
-- 5,001 again. A release that keeps a row under a higher number must go
-- back first. No row is changed or removed: while an import still holds a
-- row numbered above 5,001 this fails, naming the check, and leaves
-- everything as it was. Such rows go when their import is cleared (30 to
-- 90 days after it, by the organisation's own setting).

ALTER TABLE crm.import_row
  DROP CONSTRAINT import_row_row_number_check,
  ADD CONSTRAINT import_row_row_number_check CHECK (row_number BETWEEN 1 AND 5001);
