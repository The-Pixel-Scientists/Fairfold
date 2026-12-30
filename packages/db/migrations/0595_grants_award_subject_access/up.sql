-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- A person given a grant in their own name, such as a fellowship or a
-- bursary, is owed the records of it when they ask for their data (#827):
-- its payments, agreement, conditions, dates, changes and repayments. The
-- export job runs as app_worker, which could read none of them but part of a
-- change. SELECT only, on the columns the grants module's list for subject
-- access names. Row-level security keeps the reads to the job's tenant.

GRANT SELECT (tenant_id, id, application_id, due_on, amount_minor, basis, condition, paid_on,
              position, created_at, created_by, requested_at, requested_by)
   ON grants.payment TO app_worker;
GRANT SELECT (tenant_id, id, application_id, terms, state, offered_at, offered_by, accepted_at,
              created_at, created_by, updated_at, updated_by, signatures_needed, offer, agreed)
   ON grants.agreement TO app_worker;
GRANT SELECT (tenant_id, id, application_id, title, payment_id, report_id, state, decided_at,
              decided_by, position, created_at, created_by)
   ON grants.award_condition TO app_worker;
GRANT SELECT (reason, award_before_minor, payments, approval_request_id, definition_key,
              step_id, settled_by, created_at, created_by, kind, starts_before, starts_after,
              ends_before, ends_after)
   ON grants.variation TO app_worker;
GRANT SELECT (tenant_id, id, application_id, starts_on, ends_on, started_on, ended_on,
              created_at, created_by, updated_at, updated_by)
   ON grants.grant_dates TO app_worker;
GRANT SELECT (tenant_id, id, application_id, amount_minor, received_on, reference, note, status,
              voided_at, voided_by, created_at, created_by)
   ON grants.repayment TO app_worker;
