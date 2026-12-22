-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0405, down: drops the registers, the policies and the trustees'
-- access. It refuses, changing nothing, while they hold a row. Row-level
-- security hides rows from migrator, but validating a check reads every row.

DO $refuse$
BEGIN
  ALTER TABLE governance.risk ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE governance.policy ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE governance.incident ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE governance.interest_confirmation ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE governance.trustee_access ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE governance.register_setting ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0405 cannot be rolled back while the registers hold rows: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE governance.trustee_access;
DROP TABLE governance.interest_confirmation;
DROP TABLE governance.incident_task;
DROP TABLE governance.incident_notice;
DROP TABLE governance.incident;
DROP TABLE governance.policy_reading;
DROP TABLE governance.policy_version;
DROP TABLE governance.policy;
DROP TABLE governance.risk_task;
DROP TABLE governance.risk_rating;
DROP TABLE governance.risk;
DROP TABLE governance.register_setting;
DROP FUNCTION governance.stamp_trustee_access();
DROP FUNCTION governance.link_file();
DROP FUNCTION governance.keep_approved_version();
