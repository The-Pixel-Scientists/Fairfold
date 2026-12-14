-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0283, up: partners and collaborators on applications and
-- grants (#195).
--
-- The applying organisation stays the lead (grants.application
-- .organisation_id). grants.application_partner names each other
-- organisation or person working on the application: an organisation, with
-- a contact person if staff know one, or a person on their own. Each has a
-- role, a key whose words each funder sets, an optional share of the grant
-- in pence and a short note on the partnership. Partners stay with the
-- application once it is awarded, so they show on the grant and on each
-- partner's record in CRM.
--
-- A party merge moves a partner to the survivor (ADR 0025), so app_api may
-- update both party keys. The server refuses the same partner twice on one
-- application; a merge may leave two rows for the survivor, which staff then
-- tidy, so the table has no unique key on the party.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

CREATE TABLE grants.application_partner (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  organisation_id uuid,
  person_id uuid,
  role text NOT NULL CHECK (role ~ '^[a-z][a-z0-9_]{0,39}$'),
  share_minor bigint CHECK (share_minor >= 0),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT application_partner_party
    CHECK (organisation_id IS NOT NULL OR person_id IS NOT NULL),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, organisation_id)
    REFERENCES party.organisation (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id)
    REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX application_partner_application
  ON grants.application_partner (tenant_id, application_id);
CREATE INDEX application_partner_organisation
  ON grants.application_partner (tenant_id, organisation_id) WHERE organisation_id IS NOT NULL;
CREATE INDEX application_partner_person
  ON grants.application_partner (tenant_id, person_id) WHERE person_id IS NOT NULL;
CREATE INDEX application_partner_created_by
  ON grants.application_partner (tenant_id, created_by);
CREATE INDEX application_partner_updated_by
  ON grants.application_partner (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.application_partner');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.application_partner
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.application_partner
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id, person_id
  ON grants.application_partner
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id', 'person_id');

GRANT SELECT, DELETE,
      INSERT (tenant_id, application_id, organisation_id, person_id, role, share_minor, note,
              created_by, updated_by),
      UPDATE (organisation_id, person_id, role, share_minor, note, updated_by)
   ON grants.application_partner TO app_api;
-- Subject access, which the worker runs, reads a person's partner rows.
GRANT SELECT (tenant_id, id, application_id, organisation_id, person_id, role, share_minor, note,
              created_by, created_at, updated_by, updated_at)
   ON grants.application_partner TO app_worker;
