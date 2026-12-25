-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0485, up: reading many rows of casework at once. The SELECT
-- policies of migration 0438 called cases.reaches_case() for every row, and
-- a definer function is planned afresh each time: a month of contacts in an
-- organisation with 2,600 cases took over half a minute, past the
-- statement limit. The rule is the same, asked of the case itself, whose
-- own policy already says whether the reader reaches it, so PostgreSQL can
-- read the cases once for a long list or look up one for a short one.
--
-- INSERT, UPDATE and DELETE still call the function: they judge a row or
-- two, and must not count emergency access.

ALTER POLICY reach_select ON cases.action USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = action.tenant_id AND c.id = action.case_id));
ALTER POLICY reach_select ON cases.appointment USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = appointment.tenant_id AND c.id = appointment.case_id));
ALTER POLICY reach_select ON cases.assessment USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = assessment.tenant_id AND c.id = assessment.case_id));
ALTER POLICY reach_select ON cases.case_access USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = case_access.tenant_id AND c.id = case_access.case_id));
ALTER POLICY reach_select ON cases.case_event USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = case_event.tenant_id AND c.id = case_event.case_id));
ALTER POLICY reach_select ON cases.contact USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = contact.tenant_id AND c.id = contact.case_id));
ALTER POLICY reach_select ON cases.copy_request USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = copy_request.tenant_id AND c.id = copy_request.case_id));
ALTER POLICY reach_select ON cases.document USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = document.tenant_id AND c.id = document.case_id));
ALTER POLICY reach_select ON cases.flag USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = flag.tenant_id AND c.id = flag.case_id));
ALTER POLICY reach_select ON cases.goal USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = goal.tenant_id AND c.id = goal.case_id));
ALTER POLICY reach_select ON cases.outcome USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = outcome.tenant_id AND c.id = outcome.case_id));

-- The audit log likewise, for the API. The worker and the operator hold no
-- grant on cases.case, so theirs goes on calling the function.
ALTER POLICY reach_case_select ON app.audit_event TO app_worker, app_operator;
CREATE POLICY reach_case_select_api ON app.audit_event AS RESTRICTIVE FOR SELECT TO app_api
  USING (reach_record_type IS DISTINCT FROM 'cases.case' OR EXISTS (
    SELECT FROM cases."case" c
     WHERE c.tenant_id = audit_event.tenant_id AND c.id = audit_event.reach_record_id));
