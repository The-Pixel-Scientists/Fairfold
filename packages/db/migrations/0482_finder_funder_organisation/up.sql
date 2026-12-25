-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0482, up: a funder in Bid Manager can say which organisation in
-- the shared record it is, so that CRM and Bid Manager lead to each other
-- (ADR 0087). Nothing is guessed: every funder so far is linked to none, and
-- somebody chooses.
--
-- Two funders can be one organisation, as where a trust runs two schemes that
-- are asked separately, so the column is not unique.

ALTER TABLE finder.funder
  ADD COLUMN organisation_id uuid,
  ADD CONSTRAINT funder_tenant_id_organisation_id_fkey
    FOREIGN KEY (tenant_id, organisation_id)
    REFERENCES party.organisation (tenant_id, id) ON DELETE RESTRICT;

CREATE INDEX funder_organisation ON finder.funder (tenant_id, organisation_id)
  WHERE organisation_id IS NOT NULL;

CREATE TRIGGER refuse_erased_party
  BEFORE INSERT OR UPDATE OF organisation_id ON finder.funder
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');

GRANT INSERT (organisation_id), UPDATE (organisation_id) ON finder.funder TO app_api;
