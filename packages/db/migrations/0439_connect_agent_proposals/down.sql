-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0439, down: remove proposed changes and their settings. The
-- changes people made through them stay, as the records' own.

REVOKE USAGE ON SCHEMA connect FROM app_warehouse;
DROP TABLE connect.agent_proposal;
DROP FUNCTION connect.check_agent_proposal();
REVOKE SELECT (tenant_id, id, keep_proposals_days, proposal_days, second_person)
  ON connect.agent_settings FROM app_worker;
ALTER TABLE connect.agent_settings
  DROP COLUMN keep_proposals_days,
  DROP COLUMN second_person,
  DROP COLUMN proposal_days;
