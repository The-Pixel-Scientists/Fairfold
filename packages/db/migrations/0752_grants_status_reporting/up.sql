-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0752, up: what reports and the warehouse give as an award now is 0
-- once its offer was withdrawn (#1207), so the role that reads for them reads
-- the status in force on a grant. Not who recorded it.

GRANT SELECT (id, application_id, status, effective_on, created_at)
  ON grants.grant_status TO app_warehouse;
