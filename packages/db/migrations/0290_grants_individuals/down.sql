-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0290, down: every application names its organisation again, so
-- individuals' applications must be gone first.

DROP TRIGGER refuse_erased_party ON grants.application;
CREATE TRIGGER refuse_erased_party
  BEFORE INSERT OR UPDATE OF applicant_person_id, organisation_id ON grants.application
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('applicant_person_id', 'organisation_id');
DROP TRIGGER keep_applicant_kind ON grants.application;
DROP FUNCTION grants.keep_applicant_kind();
DROP INDEX grants.application_host_organisation;
DROP INDEX grants.application_live_once_individual;
ALTER TABLE grants.application
  DROP CONSTRAINT application_host_organisation,
  DROP CONSTRAINT application_host_individual,
  DROP CONSTRAINT application_applicant_organisation,
  ALTER COLUMN organisation_id SET NOT NULL,
  DROP COLUMN host_organisation_id,
  DROP COLUMN applicant_kind;

ALTER TABLE grants.round_entry
  DROP CONSTRAINT round_entry_host_individuals,
  DROP CONSTRAINT round_entry_individuals_open,
  DROP COLUMN host,
  DROP COLUMN applicants;
