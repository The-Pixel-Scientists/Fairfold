-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0196, up: the countries where a grant's work happens and the
-- countries whose people benefit, for each submitted application.
--
-- A country is an ISO 3166-1 alpha-2 code, as an address's is, in the list
-- the party contracts hold (modules/party/src/contracts/countries.ts); the
-- API checks it against that list and the database checks its shape. Staff
-- replace an application's countries whole, so rows are inserted and
-- deleted, never updated. Each country is listed once for each role.

CREATE TABLE grants.application_country (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('work', 'benefit')),
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  position integer NOT NULL CHECK (position BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT application_country_once UNIQUE (tenant_id, application_id, role, country_code),
  CONSTRAINT application_country_position_once
    UNIQUE (tenant_id, application_id, role, position),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('grants.application_country');
SELECT app.deny_command('grants.application_country', 'UPDATE');
GRANT SELECT, DELETE,
      INSERT (tenant_id, application_id, role, country_code, position, created_by)
   ON grants.application_country TO app_api;
