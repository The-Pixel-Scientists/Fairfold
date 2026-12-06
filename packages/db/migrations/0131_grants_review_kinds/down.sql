-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0131, down: stages lose their kind of review and due date.

ALTER TABLE grants.stage
  DROP COLUMN reviews_due_on,
  DROP COLUMN review_kind;
