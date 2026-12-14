-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0260, up: a grant's lifecycle status and the staff roles on it,
-- each over time (#205).
--
-- The grants register works out where a grant stands from its records
-- (decision sent, agreement accepted, closed), but some steps are a choice
-- staff make that no record shows: an offer withdrawn, a grant completed or
-- closed before its work was done. grants.grant_status keeps each status a
-- grant has been given, from the date it took effect; the latest is the one
-- that stands. Rows are never changed or removed, so the history is whole.
-- The status keys are fixed; each funder names them through its wording.
--
-- grants.grant_role keeps who held which role on a grant and when: case
-- officer, lead, director, budget holder or finance contact by default. A
-- role ends on a date; a new holder of the same role ends the last one's.
-- Only the end date of a role may change, and a role is never removed. Role
-- keys are the funder's own, shaped as wording keys, so a funder may name and
-- add roles of its own.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

CREATE TABLE grants.grant_status (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN (
    'under_offer', 'awarded', 'offer_withdrawn', 'completed', 'closed_incomplete'
  )),
  effective_on date NOT NULL,
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX grant_status_application
  ON grants.grant_status (tenant_id, application_id, effective_on, created_at);
CREATE INDEX grant_status_recorded_by ON grants.grant_status (tenant_id, recorded_by);
SELECT app.enable_tenant_rls('grants.grant_status');
SELECT app.deny_command('grants.grant_status', 'UPDATE');
SELECT app.deny_command('grants.grant_status', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.grant_status
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

GRANT SELECT, INSERT (tenant_id, application_id, status, effective_on, recorded_by)
   ON grants.grant_status TO app_api;

CREATE TABLE grants.grant_role (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  role text NOT NULL CHECK (role ~ '^[a-z][a-z0-9_]{0,39}$'),
  membership_id uuid NOT NULL,
  starts_on date NOT NULL,
  ends_on date,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT grant_role_dates CHECK (ends_on IS NULL OR ends_on >= starts_on),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
-- One holder of a role at a time on a grant.
CREATE UNIQUE INDEX grant_role_current
  ON grants.grant_role (tenant_id, application_id, role) WHERE ends_on IS NULL;
CREATE INDEX grant_role_membership ON grants.grant_role (tenant_id, membership_id);
CREATE INDEX grant_role_created_by ON grants.grant_role (tenant_id, created_by);
SELECT app.enable_tenant_rls('grants.grant_role');
SELECT app.deny_command('grants.grant_role', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.grant_role
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.grant_role
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

GRANT SELECT,
      INSERT (tenant_id, application_id, role, membership_id, starts_on, ends_on, created_by),
      UPDATE (ends_on)
   ON grants.grant_role TO app_api;
