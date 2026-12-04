-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0121, down: drop the round's monitoring form, its check and
-- app_api's right to set it. Which form each round used for monitoring is
-- lost; the form versions and any monitoring responses stay.

REVOKE UPDATE (monitoring_form_version_id) ON grants.round FROM app_api;
DROP TRIGGER check_round_monitoring_form ON grants.round;
DROP FUNCTION grants.check_round_monitoring_form();
ALTER TABLE grants.round
  DROP CONSTRAINT round_monitoring_form,
  DROP COLUMN monitoring_form_version_id;
