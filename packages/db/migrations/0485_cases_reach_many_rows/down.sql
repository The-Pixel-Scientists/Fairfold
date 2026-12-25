-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0485, down: the SELECT policies of migration 0438 again.

DROP POLICY reach_case_select_api ON app.audit_event;
ALTER POLICY reach_case_select ON app.audit_event TO app_api, app_worker, app_operator;
ALTER POLICY reach_select ON cases.action USING (cases.reaches_case(case_id, true));
ALTER POLICY reach_select ON cases.appointment USING (cases.reaches_case(case_id, true));
ALTER POLICY reach_select ON cases.assessment USING (cases.reaches_case(case_id, true));
ALTER POLICY reach_select ON cases.case_access USING (cases.reaches_case(case_id, true));
ALTER POLICY reach_select ON cases.case_event USING (cases.reaches_case(case_id, true));
ALTER POLICY reach_select ON cases.contact USING (cases.reaches_case(case_id, true));
ALTER POLICY reach_select ON cases.copy_request USING (cases.reaches_case(case_id, true));
ALTER POLICY reach_select ON cases.document USING (cases.reaches_case(case_id, true));
ALTER POLICY reach_select ON cases.flag USING (cases.reaches_case(case_id, true));
ALTER POLICY reach_select ON cases.goal USING (cases.reaches_case(case_id, true));
ALTER POLICY reach_select ON cases.outcome USING (cases.reaches_case(case_id, true));
