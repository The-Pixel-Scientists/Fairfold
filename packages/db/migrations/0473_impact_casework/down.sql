-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0473, down: drop the casework service a result names. Which
-- service each figure came from would be lost, so this refuses, before it
-- changes anything, while any result names one. Row-level security hides
-- every tenant's rows from migrator, but validating a check reads every row
-- whatever the policies. Outside development the rollback for this migration
-- is a restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE impact.result ADD CONSTRAINT rollback_no_case_service CHECK (case_service_id IS NULL);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0473 cannot be rolled back while a result names the casework service it is from: the link would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

REVOKE INSERT (case_service_id) ON impact.result FROM app_api;
DROP INDEX impact.result_case_service;
ALTER TABLE impact.result
  DROP CONSTRAINT rollback_no_case_service,
  DROP CONSTRAINT result_case_service_few,
  DROP CONSTRAINT result_case_service_source,
  DROP CONSTRAINT result_source_check,
  DROP COLUMN case_service_id,
  ADD CONSTRAINT result_source_check
    CHECK (source IN ('manual', 'monitoring_report', 'project', 'form'));
