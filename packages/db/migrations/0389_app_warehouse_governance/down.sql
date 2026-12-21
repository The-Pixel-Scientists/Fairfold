-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0389, down: the warehouse no longer reads Governance.
REVOKE SELECT ON governance.board, governance.board_member, governance.meeting,
  governance.meeting_attendance, governance.decision_record, governance.vote,
  governance.decision_subject, governance.delegation_rule FROM app_warehouse;
REVOKE USAGE ON SCHEMA governance FROM app_warehouse;
