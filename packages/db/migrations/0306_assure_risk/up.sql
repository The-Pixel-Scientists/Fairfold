-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0306, up: due diligence risk signals and the check queue
-- (issues 203 and 186).
--
-- - assure.risk_setting: one row per tenant, the rules its signals use. A
--   null threshold switches that signal off. How long a finished checklist
--   stays good, and how many days before it runs out the queue warns, are
--   set here too.
-- - assure.country_risk: the tenant's country risk list, a score from 0
--   (lowest risk) to 100 (highest) for each country it scores. The list is
--   replaced whole, so rows are inserted and deleted, never updated.
-- - assure.organisation_income: an organisation's income as a member
--   entered it, beside what the registers report. Kept as written.
-- - assure.organisation_rating: the risk rating a member gave an
--   organisation, with the signals raised when they gave it. Kept as
--   written; the newest is the rating.
-- - assure.checklist_response.completed_at: when the answers were last
--   saved complete, so a check can run out.
-- - assure.monitoring_visit.planned: a visit booked but not yet made, for
--   the calendar.
--
-- Incomes and ratings are records of what was known when, so a merge leaves
-- them on the party they were written for, as lookup snapshots stay. Neither
-- holds free text, so erasure has nothing to clear in them.

CREATE TABLE assure.risk_setting (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_threshold smallint CHECK (country_threshold BETWEEN 1 AND 100),
  country_action text NOT NULL DEFAULT '' CHECK (char_length(country_action) <= 500
    AND country_action !~ '[[:cntrl:]]' AND country_action = btrim(country_action)),
  country_source text NOT NULL DEFAULT '' CHECK (char_length(country_source) <= 200
    AND country_source !~ '[[:cntrl:]]' AND country_source = btrim(country_source)),
  size_percent smallint CHECK (size_percent BETWEEN 1 AND 1000),
  size_action text NOT NULL DEFAULT '' CHECK (char_length(size_action) <= 500
    AND size_action !~ '[[:cntrl:]]' AND size_action = btrim(size_action)),
  reports_shown boolean NOT NULL DEFAULT true,
  check_valid_months smallint CHECK (check_valid_months BETWEEN 1 AND 120),
  check_warning_days smallint NOT NULL DEFAULT 30 CHECK (check_warning_days BETWEEN 0 AND 365),
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT risk_setting_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('assure.risk_setting');
SELECT app.deny_command('assure.risk_setting', 'DELETE');
CREATE TRIGGER stamp_now BEFORE INSERT ON assure.risk_setting
  FOR EACH ROW EXECUTE FUNCTION assure.stamp_now('created_at', 'updated_at');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON assure.risk_setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TABLE assure.country_risk (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  score smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT country_risk_once UNIQUE (tenant_id, country_code),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('assure.country_risk');
SELECT app.deny_command('assure.country_risk', 'UPDATE');
CREATE TRIGGER stamp_now BEFORE INSERT ON assure.country_risk
  FOR EACH ROW EXECUTE FUNCTION assure.stamp_now('created_at');

CREATE TABLE assure.organisation_income (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  income_minor bigint NOT NULL CHECK (income_minor BETWEEN 0 AND 100000000000000),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  year_end date NOT NULL,
  source text NOT NULL
    CHECK (source IN ('annual_accounts', 'management_accounts', 'applicant_stated')),
  entered_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, organisation_id)
    REFERENCES party.organisation (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, entered_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX organisation_income_organisation
  ON assure.organisation_income (tenant_id, organisation_id, year_end DESC, created_at DESC);
SELECT app.enable_tenant_rls('assure.organisation_income');
SELECT app.deny_command('assure.organisation_income', 'UPDATE');
SELECT app.deny_command('assure.organisation_income', 'DELETE');
CREATE TRIGGER stamp_now BEFORE INSERT ON assure.organisation_income
  FOR EACH ROW EXECUTE FUNCTION assure.stamp_now('created_at');
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id
  ON assure.organisation_income
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');

CREATE TABLE assure.organisation_rating (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  rating text NOT NULL CHECK (rating IN ('low', 'medium', 'high')),
  signals text[] NOT NULL DEFAULT '{}'
    CHECK (signals <@ ARRAY['country', 'size', 'reports']::text[]),
  rated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, organisation_id)
    REFERENCES party.organisation (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, rated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX organisation_rating_organisation
  ON assure.organisation_rating (tenant_id, organisation_id, created_at DESC);
SELECT app.enable_tenant_rls('assure.organisation_rating');
SELECT app.deny_command('assure.organisation_rating', 'UPDATE');
SELECT app.deny_command('assure.organisation_rating', 'DELETE');
CREATE TRIGGER stamp_now BEFORE INSERT ON assure.organisation_rating
  FOR EACH ROW EXECUTE FUNCTION assure.stamp_now('created_at');
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id
  ON assure.organisation_rating
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');

ALTER TABLE assure.checklist_response ADD COLUMN completed_at timestamptz;
CREATE INDEX checklist_response_completed
  ON assure.checklist_response (tenant_id, completed_at);

ALTER TABLE assure.monitoring_visit ADD COLUMN planned boolean NOT NULL DEFAULT false;

GRANT SELECT,
      INSERT (tenant_id, country_threshold, country_action, country_source, size_percent,
              size_action, reports_shown, check_valid_months, check_warning_days, updated_by),
      UPDATE (country_threshold, country_action, country_source, size_percent, size_action,
              reports_shown, check_valid_months, check_warning_days, updated_by)
   ON assure.risk_setting TO app_api;
GRANT SELECT, DELETE, INSERT (tenant_id, country_code, score, created_by)
   ON assure.country_risk TO app_api;
GRANT SELECT,
      INSERT (tenant_id, organisation_id, income_minor, currency, year_end, source, entered_by)
   ON assure.organisation_income TO app_api;
GRANT SELECT, INSERT (tenant_id, organisation_id, rating, signals, rated_by)
   ON assure.organisation_rating TO app_api;
GRANT INSERT (completed_at), UPDATE (completed_at) ON assure.checklist_response TO app_api;
GRANT INSERT (planned), UPDATE (planned) ON assure.monitoring_visit TO app_api;
GRANT SELECT ON assure.risk_setting, assure.country_risk, assure.organisation_income,
      assure.organisation_rating
  TO app_worker;
