-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0125, down: take back app_api's re-point of assure's working
-- references, and restore migration 0057's denial of an attendee update and
-- migration 0110's four dismissal reasons. Rows a merge moved stay where
-- they are. A flag a merge closed would break the restored reasons, so this
-- refuses, before it changes anything, while one exists, even one row-level
-- security hides from migrator: validating a check reads every row. Outside
-- development the rollback for this migration is a restore from backup
-- (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE assure.duplicate_flag
    DROP CONSTRAINT duplicate_flag_dismiss_reason_check,
    ADD CONSTRAINT duplicate_flag_dismiss_reason_check CHECK (dismiss_reason IN (
      'different_organisation', 'different_person', 'related_but_separate', 'duplicate_allowed'));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0125 cannot be rolled back while a merge has closed an assure.duplicate_flag: its reason would break the restored check.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

REVOKE UPDATE (person_id) ON assure.visit_attendee FROM app_api;
REVOKE UPDATE (organisation_id) ON assure.monitoring_visit FROM app_api;

SELECT app.deny_command('assure.visit_attendee', 'UPDATE');
