-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0150, up: a result may come from a grantee's report. Such a
-- result names the application whose grant the figure was reported for, and
-- its source is monitoring_report; a result staff measured themselves names
-- none and stays manual. The pair is set when the result is recorded and,
-- like its indicator, programme and period, never changes.
--
-- The application is named by its id alone, with no foreign key, as a
-- programme is: grants does not publish that key (ADR 0016), so the server
-- checks it through grants' contract. The result still names no party: the
-- figure is a total about the funded work, and the application belongs to
-- grants, which answers for the people on it.
--
-- app_api, which already records results, may now set the two columns when
-- it inserts one; no role gains any other right. Results keep their
-- row-level security, policies and triggers.

ALTER TABLE impact.result
  ADD COLUMN application_id uuid,
  ADD CONSTRAINT result_report_application
    CHECK ((source = 'monitoring_report') = (application_id IS NOT NULL));

CREATE INDEX result_application ON impact.result (tenant_id, application_id)
  WHERE application_id IS NOT NULL;

GRANT INSERT (source, application_id) ON impact.result TO app_api;
