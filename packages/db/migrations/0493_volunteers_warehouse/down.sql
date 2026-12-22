-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0493, down: the warehouse no longer reads Volunteers.
REVOKE SELECT ON volunteers.role, volunteers.stage, volunteers.volunteer, volunteers.involvement,
  volunteers.shift, volunteers.booking, volunteers.hours, volunteers.expense_claim
  FROM app_warehouse;
REVOKE USAGE ON SCHEMA volunteers FROM app_warehouse;
