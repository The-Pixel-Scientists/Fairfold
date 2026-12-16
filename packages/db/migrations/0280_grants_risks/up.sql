-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0280, up: a risk register on applications and grants (#198).
--
-- grants.risk is one risk on one application or grant: what kind of risk it
-- is, a short title, what could happen and who owns it. The kinds are the
-- funder's own, stored as wording keys (risk_category.<key>), so a funder
-- may name the shipped ones and add its own without a migration.
--
-- grants.risk_review keeps every assessment of a risk: likelihood and impact
-- on a one to five scale, whether it is open, managed or closed, what is
-- being done about it and when it is next looked at. The latest review is
-- where the risk stands; earlier ones are its history, so a register can
-- show how a risk moved over the life of a grant. Reviews are never changed
-- or removed.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

CREATE TABLE grants.risk (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  category text NOT NULL CHECK (category ~ '^[a-z][a-z0-9_]{0,39}$'),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  owner_id uuid,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, owner_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX risk_application ON grants.risk (tenant_id, application_id);
CREATE INDEX risk_owner ON grants.risk (tenant_id, owner_id);
CREATE INDEX risk_created_by ON grants.risk (tenant_id, created_by);
CREATE INDEX risk_updated_by ON grants.risk (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.risk');
SELECT app.deny_command('grants.risk', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.risk
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.risk
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

GRANT SELECT,
      INSERT (tenant_id, application_id, category, title, description, owner_id, created_by,
              updated_by),
      UPDATE (category, title, description, owner_id, updated_by)
   ON grants.risk TO app_api;

CREATE TABLE grants.risk_review (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  risk_id uuid NOT NULL,
  likelihood smallint NOT NULL CHECK (likelihood BETWEEN 1 AND 5),
  impact smallint NOT NULL CHECK (impact BETWEEN 1 AND 5),
  status text NOT NULL CHECK (status IN ('open', 'managed', 'closed')),
  mitigation text NOT NULL DEFAULT '' CHECK (char_length(mitigation) <= 4000),
  review_on date,
  reviewed_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, risk_id) REFERENCES grants.risk (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, reviewed_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX risk_review_risk ON grants.risk_review (tenant_id, risk_id, created_at);
CREATE INDEX risk_review_reviewed_by ON grants.risk_review (tenant_id, reviewed_by);
SELECT app.enable_tenant_rls('grants.risk_review');
SELECT app.deny_command('grants.risk_review', 'UPDATE');
SELECT app.deny_command('grants.risk_review', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.risk_review
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

GRANT SELECT,
      INSERT (tenant_id, risk_id, likelihood, impact, status, mitigation, review_on, reviewed_by)
   ON grants.risk_review TO app_api;
