-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0595, down: the export job reads none of a grant's own records.

REVOKE SELECT (tenant_id, id, application_id, due_on, amount_minor, basis, condition, paid_on,
              position, created_at, created_by, requested_at, requested_by)
   ON grants.payment FROM app_worker;
REVOKE SELECT (tenant_id, id, application_id, terms, state, offered_at, offered_by, accepted_at,
              created_at, created_by, updated_at, updated_by, signatures_needed, offer, agreed)
   ON grants.agreement FROM app_worker;
REVOKE SELECT (tenant_id, id, application_id, title, payment_id, report_id, state, decided_at,
              decided_by, position, created_at, created_by)
   ON grants.award_condition FROM app_worker;
REVOKE SELECT (reason, award_before_minor, payments, approval_request_id, definition_key,
              step_id, settled_by, created_at, created_by, kind, starts_before, starts_after,
              ends_before, ends_after)
   ON grants.variation FROM app_worker;
REVOKE SELECT (tenant_id, id, application_id, starts_on, ends_on, started_on, ended_on,
              created_at, created_by, updated_at, updated_by)
   ON grants.grant_dates FROM app_worker;
REVOKE SELECT (tenant_id, id, application_id, amount_minor, received_on, reference, note,
              status, voided_at, voided_by, created_at, created_by)
   ON grants.repayment FROM app_worker;
