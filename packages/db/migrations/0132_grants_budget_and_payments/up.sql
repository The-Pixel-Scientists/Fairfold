-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0132, up: a project budget and a payment schedule for each
-- submitted application.
--
-- A budget line is a category of spending in one year, or one quarter of
-- it, with the amount planned, the amount contracted once there is an
-- award, and the amount actually spent once the grantee reports it. A
-- category is a funder's own word, such as "Staff" or "Equipment", and must
-- not name a person.
--
-- A payment is an instalment of an award due on a date. A liability is a
-- payment the funder is bound to make; a contingent one depends on a
-- condition, such as a progress report being accepted, which it states. The
-- finance team reads them month by month as a commitment schedule. Only an
-- application with an accepted decision has payments, and they never add up
-- to more than its award; the API checks both. Amounts are in pence, in
-- pounds as every award is (migration 0013). Staff replace a budget or a
-- schedule whole, so rows are inserted and deleted, never updated.

CREATE TABLE grants.budget_line (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  category text NOT NULL
    CONSTRAINT budget_line_category_length CHECK (char_length(category) BETWEEN 1 AND 60)
    CONSTRAINT budget_line_category_text CHECK (category !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  quarter integer CHECK (quarter BETWEEN 1 AND 4),
  planned_minor bigint NOT NULL CHECK (planned_minor BETWEEN 0 AND 100000000000),
  contracted_minor bigint CHECK (contracted_minor BETWEEN 0 AND 100000000000),
  actual_minor bigint CHECK (actual_minor BETWEEN 0 AND 100000000000),
  position integer NOT NULL CHECK (position >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT budget_line_position_once UNIQUE (tenant_id, application_id, position),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX budget_line_once
  ON grants.budget_line (tenant_id, application_id, lower(category), year, coalesce(quarter, 0));
SELECT app.enable_tenant_rls('grants.budget_line');
SELECT app.deny_command('grants.budget_line', 'UPDATE');
GRANT SELECT, DELETE,
      INSERT (tenant_id, application_id, category, year, quarter, planned_minor,
              contracted_minor, actual_minor, position, created_by)
   ON grants.budget_line TO app_api;

CREATE TABLE grants.payment (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  due_on date NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 100000000000),
  basis text NOT NULL CHECK (basis IN ('liability', 'contingent')),
  condition text NOT NULL DEFAULT ''
    CONSTRAINT payment_condition_length CHECK (char_length(condition) <= 200)
    CONSTRAINT payment_condition_text CHECK (condition !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  paid_on date,
  position integer NOT NULL CHECK (position >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT payment_position_once UNIQUE (tenant_id, application_id, position),
  -- A contingent payment says what it depends on; a liability depends on nothing.
  CONSTRAINT payment_condition_basis CHECK ((basis = 'contingent') = (condition <> '')),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX payment_due ON grants.payment (tenant_id, due_on);
SELECT app.enable_tenant_rls('grants.payment');
SELECT app.deny_command('grants.payment', 'UPDATE');
GRANT SELECT, DELETE,
      INSERT (tenant_id, application_id, due_on, amount_minor, basis, condition, paid_on,
              position, created_by)
   ON grants.payment TO app_api;
