-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0552 (#368, ADR 0016 and 0061): whether a funder sends personal
-- data to its own warehouse. No row means no, and no is what every funder
-- has until somebody chooses otherwise. Each choice is a row of its own with
-- who made it and when, and is never changed or deleted, so the newest is
-- the one in force and the rest are its history.
--
-- Personal data is never kept as a warehouse version. A run reads it, sends
-- it whole and keeps a digest of what it sent, so the next run can tell
-- whether anything differs, and whether there is anything to take out again
-- after the funder says no.

CREATE TABLE app.warehouse_personal_choice (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  allowed boolean NOT NULL,
  chosen_by uuid NOT NULL,
  chosen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, chosen_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('app.warehouse_personal_choice');
DROP POLICY tenant_delete ON app.warehouse_personal_choice;
CREATE POLICY deny_delete ON app.warehouse_personal_choice AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
CREATE INDEX warehouse_personal_choice_newest
  ON app.warehouse_personal_choice (tenant_id, chosen_at DESC, id DESC);
CREATE INDEX warehouse_personal_choice_chosen_by
  ON app.warehouse_personal_choice (tenant_id, chosen_by);

GRANT SELECT, INSERT (tenant_id, allowed, chosen_by) ON app.warehouse_personal_choice TO app_api;
GRANT SELECT ON app.warehouse_personal_choice TO app_worker;

ALTER TABLE app.warehouse_run
  -- The SHA-256 of the personal data a run that worked sent; null when it sent none.
  ADD COLUMN personal_digest text
    CONSTRAINT warehouse_run_personal_digest CHECK (
      personal_digest IS NULL
      OR (personal_digest ~ '^[0-9a-f]{64}$' AND status = 'succeeded'));
GRANT UPDATE (personal_digest) ON app.warehouse_run TO app_worker;

-- The worker already reads people's names and contact details and a postcode.
-- To send an organisation's address it reads the rest of it.
GRANT SELECT (address_line1, address_line2, address_town, address_country_code)
  ON party.organisation TO app_worker;
