-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0290, up: individuals apply as themselves (#209).
--
-- A round's entry rules say who applies: organisations, as every round has
-- until now, or individuals (fellowships, career awards, bursaries). An
-- individual's application names no applying organisation: the person is
-- the applicant, and is the payee and the party checked. A round for
-- individuals may ask for a host organisation (a university, a lab, a
-- charity that hosts the work), optionally or always; the host is recorded
-- on the application and is never the applicant.
--
-- grants.application.applicant_kind says which an application is, fixed
-- when it starts. An organisation's application names its organisation, as
-- before; an individual's names none. A person has one live application in
-- a round for individuals, as an organisation has one in a round for
-- organisations. Rounds for individuals are open to all for now: invitations
-- name organisations.

ALTER TABLE grants.round_entry
  ADD COLUMN applicants text NOT NULL DEFAULT 'organisations'
    CONSTRAINT round_entry_applicants CHECK (applicants IN ('organisations', 'individuals')),
  ADD COLUMN host text NOT NULL DEFAULT 'none'
    CONSTRAINT round_entry_host CHECK (host IN ('none', 'optional', 'required')),
  ADD CONSTRAINT round_entry_individuals_open
    CHECK (applicants = 'organisations' OR access = 'open'),
  ADD CONSTRAINT round_entry_host_individuals
    CHECK (applicants = 'individuals' OR host = 'none');
GRANT INSERT (applicants, host), UPDATE (applicants, host) ON grants.round_entry TO app_api;

ALTER TABLE grants.application
  ADD COLUMN applicant_kind text NOT NULL DEFAULT 'organisation'
    CONSTRAINT application_applicant_kind CHECK (applicant_kind IN ('organisation', 'individual')),
  ADD COLUMN host_organisation_id uuid,
  ALTER COLUMN organisation_id DROP NOT NULL,
  ADD CONSTRAINT application_applicant_organisation
    CHECK ((applicant_kind = 'organisation') = (organisation_id IS NOT NULL)),
  ADD CONSTRAINT application_host_individual
    CHECK (host_organisation_id IS NULL OR applicant_kind = 'individual'),
  ADD CONSTRAINT application_host_organisation
    FOREIGN KEY (tenant_id, host_organisation_id)
    REFERENCES party.organisation (tenant_id, id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX application_live_once_individual
  ON grants.application (tenant_id, round_id, applicant_person_id)
  WHERE applicant_kind = 'individual' AND status <> 'withdrawn';
CREATE INDEX application_host_organisation ON grants.application (tenant_id, host_organisation_id)
  WHERE host_organisation_id IS NOT NULL;

-- The kind is fixed once the application starts.
CREATE FUNCTION grants.keep_applicant_kind()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.applicant_kind IS DISTINCT FROM OLD.applicant_kind THEN
    RAISE EXCEPTION 'An application applies as an organisation or an individual from the start.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_applicant_kind BEFORE UPDATE OF applicant_kind ON grants.application
  FOR EACH ROW EXECUTE FUNCTION grants.keep_applicant_kind();

DROP TRIGGER refuse_erased_party ON grants.application;
CREATE TRIGGER refuse_erased_party
  BEFORE INSERT OR UPDATE OF applicant_person_id, organisation_id, host_organisation_id
  ON grants.application
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party(
    'applicant_person_id', 'organisation_id', 'host_organisation_id');

GRANT INSERT (applicant_kind, host_organisation_id), UPDATE (host_organisation_id)
   ON grants.application TO app_api;
GRANT SELECT (applicant_kind, host_organisation_id) ON grants.application TO app_worker;
