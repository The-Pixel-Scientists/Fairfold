-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0470, up: a result may be worked out from the answers to one of
-- the organisation's own forms, such as a survey, whose question asks for an
-- indicator. Such a result names the form and its source is form. Like a
-- result from a grantee's report or a project, the pair is set when the
-- result is recorded and never changes.
--
-- The form is named by its id alone, with no foreign key: Forms answers for
-- it, and the server works the figure out through Forms' own server
-- (ADR 0016). No response is named, so a result stays a total about the
-- work and never leads to a person.
--
-- app_api, which already records results, may now set the column when it
-- inserts one; no role gains any other right. Results keep their row-level
-- security, policies and triggers.

ALTER TABLE impact.result
  ADD COLUMN form_id uuid,
  DROP CONSTRAINT result_source_check,
  ADD CONSTRAINT result_source_check
    CHECK (source IN ('manual', 'monitoring_report', 'project', 'form')),
  ADD CONSTRAINT result_form_source
    CHECK ((source = 'form') = (form_id IS NOT NULL));

CREATE INDEX result_form ON impact.result (tenant_id, form_id)
  WHERE form_id IS NOT NULL;

GRANT INSERT (form_id) ON impact.result TO app_api;
