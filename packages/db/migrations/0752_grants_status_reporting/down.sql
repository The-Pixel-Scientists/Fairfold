-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0752, down.

REVOKE SELECT (id, application_id, status, effective_on, created_at)
  ON grants.grant_status FROM app_warehouse;
