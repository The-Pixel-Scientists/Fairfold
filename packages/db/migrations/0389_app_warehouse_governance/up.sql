-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0389, up: Governance feeds the warehouse (#356). app_warehouse
-- reads the columns the governance data contract sends, and the tenant id
-- each table's row-level security checks: never a board's description, a
-- meeting's place or minutes, a decision's wording, a rule's note, which
-- interest a vote was checked against, agenda items or the register of
-- interests.
GRANT USAGE ON SCHEMA governance TO app_warehouse;
GRANT SELECT (tenant_id, id, name, kind, parent_id, quorum, archived_at, created_at)
  ON governance.board TO app_warehouse;
GRANT SELECT (tenant_id, id, board_id, person_id, role, started_on, ended_on, term_ends_on)
  ON governance.board_member TO app_warehouse;
GRANT SELECT (tenant_id, id, board_id, title, held_on, status, minutes_approved_at)
  ON governance.meeting TO app_warehouse;
GRANT SELECT (tenant_id, id, meeting_id, person_id, status)
  ON governance.meeting_attendance TO app_warehouse;
GRANT SELECT (tenant_id, id, board_id, meeting_id, title, outcome, decided_on, votes_for,
              votes_against, votes_abstained)
  ON governance.decision_record TO app_warehouse;
GRANT SELECT (tenant_id, id, decision_id, person_id, choice)
  ON governance.vote TO app_warehouse;
GRANT SELECT (tenant_id, id, decision_id, organisation_id)
  ON governance.decision_subject TO app_warehouse;
GRANT SELECT (tenant_id, id, duty, action, ceiling_minor, currency, approvers, holder_kind,
              holder_role, holder_team_id, holder_board_id, ends_on, created_at)
  ON governance.delegation_rule TO app_warehouse;
