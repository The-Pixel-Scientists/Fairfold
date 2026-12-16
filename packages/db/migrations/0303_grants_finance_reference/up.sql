-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0303, up: the code a funder's finance system knows a grant by
-- (issue 206), such as a cost centre or project code, one for each awarded
-- application. It starts with a letter or digit, so no spreadsheet reads it
-- as a formula when Payments exports it. Staff who record decisions set it;
-- an application with none has no row. The tenant's own under row-level
-- security.

CREATE TABLE grants.finance_reference (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  reference text NOT NULL
    CONSTRAINT finance_reference_code CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT finance_reference_once UNIQUE (tenant_id, application_id),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX finance_reference_updated_by ON grants.finance_reference (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.finance_reference');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.finance_reference
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, application_id, reference, updated_by),
      UPDATE (reference, updated_by)
   ON grants.finance_reference TO app_api;
-- A subject access request, which the worker answers, includes it.
GRANT SELECT ON grants.finance_reference TO app_worker;
