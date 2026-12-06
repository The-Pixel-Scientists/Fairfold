-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0150, down: drop the application a reported result names, and
-- app_api's right to set a result's source. Which grant each reported
-- figure came from would be lost, so this refuses, before it changes
-- anything, while any result names an application. Row-level security hides
-- every tenant's rows from migrator, but validating a check reads every row
-- whatever the policies. Outside development the rollback for this
-- migration is a restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE impact.result ADD CONSTRAINT rollback_manual CHECK (application_id IS NULL);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0150 cannot be rolled back while a result names the application it was reported for: the link would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

REVOKE INSERT (source, application_id) ON impact.result FROM app_api;
DROP INDEX impact.result_application;
ALTER TABLE impact.result
  DROP CONSTRAINT rollback_manual,
  DROP CONSTRAINT result_report_application,
  DROP COLUMN application_id;
