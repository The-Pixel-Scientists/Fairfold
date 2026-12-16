-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0306, down: remove the risk signals' settings, country list,
-- entered incomes and ratings, a check's completion time and a visit's
-- planned flag, in reverse order. Rows cannot come back, so outside
-- development the rollback for this migration is a restore from backup.

ALTER TABLE assure.monitoring_visit DROP COLUMN planned;
DROP INDEX assure.checklist_response_completed;
ALTER TABLE assure.checklist_response DROP COLUMN completed_at;
DROP TABLE assure.organisation_rating;
DROP TABLE assure.organisation_income;
DROP TABLE assure.country_risk;
DROP TABLE assure.risk_setting;
