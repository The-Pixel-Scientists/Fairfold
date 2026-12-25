-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0473, up: a result may be a count of the cases in one of Case
-- Management's services over some months (ADR 0092). Such a result names the
-- service and its source is casework. Like a result from a form or a
-- project, the pair is set when the result is recorded and never changes.
--
-- The service is named by its id alone, with no foreign key: Case Management
-- answers for it, and counts the cases itself (ADR 0016). No case is named,
-- and a count from 1 to 4 is never handed over or stored, so a result cannot
-- lead to a person.
--
-- app_api, which already records results, may now set the column when it
-- inserts one; no role gains any other right. Results keep their row-level
-- security, policies and triggers.

ALTER TABLE impact.result
  ADD COLUMN case_service_id uuid,
  DROP CONSTRAINT result_source_check,
  ADD CONSTRAINT result_source_check
    CHECK (source IN ('manual', 'monitoring_report', 'project', 'form', 'casework')),
  ADD CONSTRAINT result_case_service_source
    CHECK ((source = 'casework') = (case_service_id IS NOT NULL)),
  ADD CONSTRAINT result_case_service_few
    CHECK (source <> 'casework' OR value = 0 OR value >= 5);

CREATE INDEX result_case_service ON impact.result (tenant_id, case_service_id)
  WHERE case_service_id IS NOT NULL;

GRANT INSERT (case_service_id) ON impact.result TO app_api;
