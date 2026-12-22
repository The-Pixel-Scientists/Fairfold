-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0417, down: the warehouse no longer reads Recruitment.
REVOKE SELECT ON people.vacancy, people.stage, people.list_item, people.candidate,
  people.stage_move, people.slot, people.offer
  FROM app_warehouse;
REVOKE USAGE ON SCHEMA people FROM app_warehouse;
