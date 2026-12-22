-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0408, up: Volunteers feeds the warehouse. app_warehouse reads
-- the columns the volunteers data contract sends, and the tenant id each
-- table's row-level security checks: never a note, a message, a reason for
-- leaving, or anything about the references, checks and training seen.
GRANT USAGE ON SCHEMA volunteers TO app_warehouse;
GRANT SELECT (tenant_id, id, title, status, places, closes_on, created_at)
  ON volunteers.role TO app_warehouse;
GRANT SELECT (tenant_id, id, name, kind) ON volunteers.stage TO app_warehouse;
GRANT SELECT (tenant_id, id, person_id, since_on, left_on)
  ON volunteers.volunteer TO app_warehouse;
GRANT SELECT (tenant_id, id, volunteer_id, role_id, stage_id, source, started_on, ended_on,
              created_at)
  ON volunteers.involvement TO app_warehouse;
GRANT SELECT (tenant_id, id, role_id, starts_at, ends_at, places, status)
  ON volunteers.shift TO app_warehouse;
GRANT SELECT (tenant_id, id, shift_id, volunteer_id, status)
  ON volunteers.booking TO app_warehouse;
GRANT SELECT (tenant_id, id, volunteer_id, role_id, worked_on, minutes, status)
  ON volunteers.hours TO app_warehouse;
GRANT SELECT (tenant_id, id, volunteer_id, status, currency, total_minor, paid_on, created_at)
  ON volunteers.expense_claim TO app_warehouse;
