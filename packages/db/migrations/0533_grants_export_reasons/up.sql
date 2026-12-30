-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0533, up: a copy of an applicant's data gives the reasons for a
-- decision by name (ADR 0115). The worker writes that copy, and could read a
-- decision's reasons only as their keys, which mean nothing to anybody.

GRANT SELECT ON grants.decision_reason_setting TO app_worker;
