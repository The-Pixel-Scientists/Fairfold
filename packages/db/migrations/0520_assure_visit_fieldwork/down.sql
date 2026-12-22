-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0520, down: remove who is going on a visit, its checklist and
-- answers, and the item a file answers, in reverse order. Rows cannot come
-- back, so outside development the rollback for this migration is a restore
-- from backup.

DROP TRIGGER keep_erased_answers ON assure.monitoring_visit;
DROP FUNCTION assure.keep_erased_visit_answers();
ALTER TABLE assure.visit_evidence DROP COLUMN item_id;
ALTER TABLE assure.monitoring_visit
  DROP CONSTRAINT monitoring_visit_answers_checklist,
  DROP COLUMN checklist_answers,
  DROP COLUMN checklist_version_id;
DROP TABLE assure.visit_member;
