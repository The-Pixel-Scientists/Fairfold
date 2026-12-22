-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0409, up: the funds schema (ADR 0016, ADR 0072): a charity's
-- funds, the periods it plans in, a budget for each fund in each period,
-- which funds each award draws on, and moves between budgets. Lists and caps
-- copy the contracts in modules/funds/src/contracts;
-- test/funds/contracts.test.ts reads them back.
--
-- Nothing here is a ledger (ADR 0041). There is no opening balance, no
-- journal and no stored total: a budget is a plan, and what is spent and
-- promised is worked out from Fairfold's own awards and payments each time
-- it is read. An amount is positive whole minor units with its currency.
--
-- An award belongs to another tool, so an allocation names its source by
-- module, kind and id, with no foreign key across modules (ADR 0016), as
-- finance.payment_request does. So does the programme a fund may pay for.
-- A fund may name its donor, who is a party.
--
-- Every table is a tenant table under app.enable_tenant_rls(), with column
-- grants. Times come from the database. The migration writes no audit
-- event: the server writes them with the actor from the session (rule 4).

CREATE SCHEMA funds AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA funds FROM PUBLIC;
GRANT USAGE ON SCHEMA funds TO app_api, app_worker, app_warehouse;

-- The organisation's own words for its kinds of fund, and how many days
-- ahead a fund's last day to spend counts as coming up. One row for each
-- tenant that has changed what ships. The API checks each type and keeps
-- every key once saved; the database checks the shape only.
CREATE TABLE funds.settings (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  types jsonb NOT NULL
    CONSTRAINT settings_types CHECK (
      jsonb_typeof(types) = 'array' AND jsonb_array_length(types) BETWEEN 1 AND 30
      AND octet_length(types::text) <= 32768),
  warn_days integer NOT NULL CONSTRAINT settings_warn_days CHECK (warn_days BETWEEN 1 AND 730),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT settings_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('funds.settings');
SELECT app.deny_command('funds.settings', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON funds.settings
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, types, warn_days, updated_by),
      UPDATE (types, warn_days, updated_by)
   ON funds.settings TO app_api;

-- A period budgets are set for, such as a financial year. Two periods never
-- share a day, so a payment falls in one at most. A closed period's budgets
-- never change.
CREATE TABLE funds.period (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
    CONSTRAINT period_name_length CHECK (char_length(name) BETWEEN 1 AND 80)
    CONSTRAINT period_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  starts_on date NOT NULL CONSTRAINT period_starts CHECK (starts_on >= DATE '2000-01-01'),
  ends_on date NOT NULL CONSTRAINT period_ends CHECK (ends_on < DATE '2101-01-01'),
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT period_order CHECK (ends_on >= starts_on),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX period_name_once ON funds.period (tenant_id, lower(name));
CREATE INDEX period_created_by ON funds.period (tenant_id, created_by);
CREATE INDEX period_updated_by ON funds.period (tenant_id, updated_by);
SELECT app.enable_tenant_rls('funds.period');
SELECT app.deny_command('funds.period', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON funds.period
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON funds.period
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- Two periods of a tenant never overlap. The lock makes two members adding
-- periods at once wait for each other. Closing takes the database's time.
CREATE FUNCTION funds.check_period()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('funds.period:' || NEW.tenant_id::text, 0));
  IF EXISTS (SELECT FROM funds.period p
              WHERE p.tenant_id = NEW.tenant_id AND p.id <> NEW.id
                AND p.starts_on <= NEW.ends_on AND p.ends_on >= NEW.starts_on) THEN
    RAISE EXCEPTION 'Two periods never share a day.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'period_overlap';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.closed_at IS NOT NULL AND NEW.closed_at IS NOT NULL
       AND (NEW.starts_on, NEW.ends_on) IS DISTINCT FROM (OLD.starts_on, OLD.ends_on) THEN
      RAISE EXCEPTION 'A closed period keeps its dates.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'period_closed';
    END IF;
    IF NEW.closed_at IS NOT NULL THEN
      NEW.closed_at := coalesce(OLD.closed_at, pg_catalog.now());
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_period BEFORE INSERT OR UPDATE ON funds.period
  FOR EACH ROW EXECUTE FUNCTION funds.check_period();
GRANT SELECT,
      INSERT (tenant_id, name, starts_on, ends_on, created_by, updated_by),
      UPDATE (name, starts_on, ends_on, closed_at, updated_by)
   ON funds.period TO app_api;

-- A fund: money given or set aside for a purpose. type_key is one of the
-- tenant's own types (funds.settings, or the shipped ones). restriction is
-- what the donor asked for, in words for a person to read; the dates and
-- uses beside it are what the service can check. A closed fund takes no new
-- award and no budget. code is what the finance system knows the fund by,
-- and starts with a letter or digit so no spreadsheet reads it as a formula.
CREATE TABLE funds.fund (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
    CONSTRAINT fund_name_length CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT fund_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  code text CONSTRAINT fund_code CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  type_key text NOT NULL CONSTRAINT fund_type_key CHECK (type_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  currency text NOT NULL CONSTRAINT fund_currency CHECK (currency ~ '^[A-Z]{3}$'),
  description text NOT NULL DEFAULT ''
    CONSTRAINT fund_description_length CHECK (char_length(description) BETWEEN 0 AND 2000)
    CONSTRAINT fund_description_text CHECK (description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  restriction text NOT NULL DEFAULT ''
    CONSTRAINT fund_restriction_length CHECK (char_length(restriction) BETWEEN 0 AND 4000)
    CONSTRAINT fund_restriction_text CHECK (restriction !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  donor_party_id uuid,
  uses text[] NOT NULL DEFAULT ARRAY['grants', 'activities', 'costs']
    CONSTRAINT fund_uses CHECK (
      cardinality(uses) BETWEEN 1 AND 3 AND array_position(uses, NULL) IS NULL
      AND uses <@ ARRAY['grants', 'activities', 'costs']::text[]),
  spend_from date,
  spend_by date,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, currency),
  CONSTRAINT fund_spend_order CHECK (spend_by >= spend_from),
  FOREIGN KEY (tenant_id, donor_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX fund_name_once ON funds.fund (tenant_id, lower(name)) WHERE closed_at IS NULL;
CREATE UNIQUE INDEX fund_code_once ON funds.fund (tenant_id, lower(code)) WHERE code IS NOT NULL;
CREATE INDEX fund_donor ON funds.fund (tenant_id, donor_party_id) WHERE donor_party_id IS NOT NULL;
CREATE INDEX fund_created_by ON funds.fund (tenant_id, created_by);
CREATE INDEX fund_updated_by ON funds.fund (tenant_id, updated_by);
SELECT app.enable_tenant_rls('funds.fund');
SELECT app.deny_command('funds.fund', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON funds.fund
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON funds.fund
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
-- Erased is final (ADR 0027): no fund is given an erased donor.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF donor_party_id ON funds.fund
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');

-- A programme a fund may pay for. A fund with none may pay for any. The
-- programme is another tool's, named by its id alone, as impact names one.
CREATE TABLE funds.fund_programme (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id uuid NOT NULL,
  programme_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT fund_programme_once UNIQUE (tenant_id, fund_id, programme_id),
  FOREIGN KEY (tenant_id, fund_id) REFERENCES funds.fund (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('funds.fund_programme');
SELECT app.deny_command('funds.fund_programme', 'UPDATE');
GRANT SELECT, DELETE, INSERT (tenant_id, fund_id, programme_id) ON funds.fund_programme TO app_api;

-- What is planned to be spent from a fund in a period, before any move. The
-- budget as it stands is this and the applied moves in, less those out. Zero
-- is a budget that has only been moved into.
CREATE TABLE funds.budget (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id uuid NOT NULL,
  period_id uuid NOT NULL,
  amount_minor bigint NOT NULL
    CONSTRAINT budget_amount CHECK (amount_minor BETWEEN 0 AND 100000000000),
  currency text NOT NULL CONSTRAINT budget_currency CHECK (currency ~ '^[A-Z]{3}$'),
  note text NOT NULL DEFAULT ''
    CONSTRAINT budget_note_length CHECK (char_length(note) BETWEEN 0 AND 1000)
    CONSTRAINT budget_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT budget_once UNIQUE (tenant_id, fund_id, period_id),
  -- A budget is in its fund's currency, which then cannot change.
  FOREIGN KEY (tenant_id, fund_id, currency) REFERENCES funds.fund (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, period_id) REFERENCES funds.period (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX budget_period ON funds.budget (tenant_id, period_id);
CREATE INDEX budget_created_by ON funds.budget (tenant_id, created_by);
CREATE INDEX budget_updated_by ON funds.budget (tenant_id, updated_by);
SELECT app.enable_tenant_rls('funds.budget');
SELECT app.deny_command('funds.budget', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON funds.budget
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON funds.budget
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- A budget changes only while its period and its fund are open. A period or
-- fund this session cannot see is left to the foreign keys to refuse.
CREATE FUNCTION funds.check_budget()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF EXISTS (SELECT FROM funds.period p
              WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.period_id
                AND p.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'A closed period''s budgets never change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'budget_period_closed';
  END IF;
  IF EXISTS (SELECT FROM funds.fund f
              WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.fund_id
                AND f.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'A closed fund''s budgets never change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'budget_fund_closed';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_budget BEFORE INSERT OR UPDATE ON funds.budget
  FOR EACH ROW EXECUTE FUNCTION funds.check_budget();
GRANT SELECT,
      INSERT (tenant_id, fund_id, period_id, amount_minor, currency, note, created_by, updated_by),
      UPDATE (amount_minor, note, updated_by)
   ON funds.budget TO app_api;

-- How much of a fund an award, or one payment of it, draws on. The server
-- replaces a source's rows together, so a row is added or removed, never
-- changed. warnings are the checks that found something, by code, and
-- reason is why the member went ahead: a warning is never kept without one.
CREATE TABLE funds.allocation (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id uuid NOT NULL,
  source_module text NOT NULL
    CONSTRAINT allocation_source_module CHECK (source_module ~ '^[a-z]{1,30}$'),
  source_kind text NOT NULL
    CONSTRAINT allocation_source_kind CHECK (source_kind ~ '^[a-z][a-z_]{0,62}$'),
  source_id uuid NOT NULL,
  amount_minor bigint NOT NULL
    CONSTRAINT allocation_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT allocation_currency CHECK (currency ~ '^[A-Z]{3}$'),
  warnings text[] NOT NULL DEFAULT ARRAY[]::text[]
    CONSTRAINT allocation_warnings CHECK (
      cardinality(warnings) <= 10 AND array_position(warnings, NULL) IS NULL
      AND array_to_string(warnings, ',') ~ '^([a-z_]{1,40}(,[a-z_]{1,40})*)?$'),
  reason text NOT NULL DEFAULT ''
    CONSTRAINT allocation_reason_length CHECK (char_length(reason) BETWEEN 0 AND 1000)
    CONSTRAINT allocation_reason_text CHECK (reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT allocation_once UNIQUE (tenant_id, source_module, source_kind, source_id, fund_id),
  CONSTRAINT allocation_reasoned CHECK (cardinality(warnings) = 0 OR reason <> ''),
  -- An award draws on a fund in the same currency.
  FOREIGN KEY (tenant_id, fund_id, currency) REFERENCES funds.fund (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX allocation_fund ON funds.allocation (tenant_id, fund_id);
CREATE INDEX allocation_created_by ON funds.allocation (tenant_id, created_by);
SELECT app.enable_tenant_rls('funds.allocation');
SELECT app.deny_command('funds.allocation', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON funds.allocation
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, fund_id, source_module, source_kind, source_id, amount_minor, currency,
              warnings, reason, created_by)
   ON funds.allocation TO app_api;

-- A move of money between two budgets, asked for by one member and approved
-- under the organisation's own approval rules (ADR 0038). What was asked
-- never changes. Both budgets are in the move's currency.
CREATE TABLE funds.budget_move (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_fund_id uuid NOT NULL,
  from_period_id uuid NOT NULL,
  to_fund_id uuid NOT NULL,
  to_period_id uuid NOT NULL,
  amount_minor bigint NOT NULL
    CONSTRAINT budget_move_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT budget_move_currency CHECK (currency ~ '^[A-Z]{3}$'),
  reason text NOT NULL
    CONSTRAINT budget_move_reason_length CHECK (char_length(reason) BETWEEN 1 AND 2000)
    CONSTRAINT budget_move_reason_text CHECK (reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  warnings text[] NOT NULL DEFAULT ARRAY[]::text[]
    CONSTRAINT budget_move_warnings CHECK (
      cardinality(warnings) <= 10 AND array_position(warnings, NULL) IS NULL
      AND array_to_string(warnings, ',') ~ '^([a-z_]{1,40}(,[a-z_]{1,40})*)?$'),
  status text NOT NULL DEFAULT 'requested'
    CONSTRAINT budget_move_status CHECK (status IN ('requested', 'applied', 'rejected', 'withdrawn')),
  approval_request_id uuid NOT NULL,
  definition_key text NOT NULL DEFAULT 'funds.budget_move'
    CONSTRAINT budget_move_approval_key CHECK (definition_key = 'funds.budget_move'),
  step_id text NOT NULL DEFAULT 'approve_move'
    CONSTRAINT budget_move_approval_step CHECK (step_id = 'approve_move'),
  settled_at timestamptz,
  settled_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, approval_request_id),
  CONSTRAINT budget_move_two CHECK ((from_fund_id, from_period_id) <> (to_fund_id, to_period_id)),
  CONSTRAINT budget_move_settled CHECK (
    (status = 'requested') = (settled_at IS NULL) AND (settled_at IS NULL) = (settled_by IS NULL)),
  FOREIGN KEY (tenant_id, from_fund_id, from_period_id)
    REFERENCES funds.budget (tenant_id, fund_id, period_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, to_fund_id, to_period_id)
    REFERENCES funds.budget (tenant_id, fund_id, period_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, from_fund_id, currency) REFERENCES funds.fund (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, to_fund_id, currency) REFERENCES funds.fund (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, settled_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX budget_move_from ON funds.budget_move (tenant_id, from_fund_id, from_period_id);
CREATE INDEX budget_move_to ON funds.budget_move (tenant_id, to_fund_id, to_period_id);
CREATE INDEX budget_move_recent ON funds.budget_move (tenant_id, created_at DESC, id);
CREATE INDEX budget_move_created_by ON funds.budget_move (tenant_id, created_by);
CREATE INDEX budget_move_settled_by ON funds.budget_move (tenant_id, settled_by)
  WHERE settled_by IS NOT NULL;
SELECT app.enable_tenant_rls('funds.budget_move');
SELECT app.deny_command('funds.budget_move', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON funds.budget_move
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER check_approval_link BEFORE INSERT ON funds.budget_move
  FOR EACH ROW EXECUTE FUNCTION app.check_approval_link();

-- A move only settles, once, and is applied only when its approval request
-- is approved. The request is the one the row was made with.
CREATE FUNCTION funds.check_move_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  approval text;
BEGIN
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'A settled move does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'budget_move_settled_fixed';
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.from_fund_id, NEW.from_period_id, NEW.to_fund_id,
      NEW.to_period_id, NEW.amount_minor, NEW.currency, NEW.reason, NEW.warnings,
      NEW.approval_request_id, NEW.definition_key, NEW.step_id, NEW.created_at, NEW.created_by)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.from_fund_id, OLD.from_period_id, OLD.to_fund_id,
      OLD.to_period_id, OLD.amount_minor, OLD.currency, OLD.reason, OLD.warnings,
      OLD.approval_request_id, OLD.definition_key, OLD.step_id, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'A move keeps what it asked for.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'budget_move_fixed';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT r.status INTO approval FROM app.approval_request r
     WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.approval_request_id;
    IF approval IS DISTINCT FROM
       (CASE NEW.status WHEN 'applied' THEN 'approved' ELSE NEW.status END) THEN
      RAISE EXCEPTION 'A move settles as its approval request did.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'budget_move_approval_needed';
    END IF;
    NEW.settled_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_move_change BEFORE UPDATE ON funds.budget_move
  FOR EACH ROW EXECUTE FUNCTION funds.check_move_change();
GRANT SELECT,
      INSERT (tenant_id, from_fund_id, from_period_id, to_fund_id, to_period_id, amount_minor,
              currency, reason, warnings, approval_request_id, created_by),
      UPDATE (status, settled_at, settled_by)
   ON funds.budget_move TO app_api;

-- A task on a fund (migration 0305).
CREATE TABLE funds.fund_task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  fund_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT fund_task_once UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.task (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, fund_id) REFERENCES funds.fund (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX fund_task_fund ON funds.fund_task (tenant_id, fund_id);
SELECT app.enable_tenant_rls('funds.fund_task');
SELECT app.deny_command('funds.fund_task', 'UPDATE');
SELECT app.deny_command('funds.fund_task', 'DELETE');
GRANT SELECT, INSERT (tenant_id, task_id, fund_id) ON funds.fund_task TO app_api;

-- A fund closes only with no move waiting on its budgets, and takes the
-- database's time. A closed fund changes only to open again, except for
-- its donor, which a merge moves.
CREATE FUNCTION funds.check_fund()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.closed_at IS NOT NULL AND NEW.closed_at IS NOT NULL
     AND (NEW.name, NEW.code, NEW.type_key, NEW.currency, NEW.description, NEW.restriction,
          NEW.uses, NEW.spend_from, NEW.spend_by)
         IS DISTINCT FROM
         (OLD.name, OLD.code, OLD.type_key, OLD.currency, OLD.description, OLD.restriction,
          OLD.uses, OLD.spend_from, OLD.spend_by) THEN
    RAISE EXCEPTION 'A closed fund does not change. Open it again first.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fund_closed';
  END IF;
  IF NEW.closed_at IS NOT NULL AND OLD.closed_at IS NULL THEN
    IF EXISTS (SELECT FROM funds.budget_move m
                WHERE m.tenant_id = NEW.tenant_id AND m.status = 'requested'
                  AND NEW.id IN (m.from_fund_id, m.to_fund_id)) THEN
      RAISE EXCEPTION 'A fund with a move waiting does not close.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fund_move_waiting';
    END IF;
    NEW.closed_at := pg_catalog.now();
  ELSIF NEW.closed_at IS NOT NULL THEN
    NEW.closed_at := OLD.closed_at;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_fund BEFORE UPDATE ON funds.fund
  FOR EACH ROW EXECUTE FUNCTION funds.check_fund();
GRANT SELECT,
      INSERT (tenant_id, name, code, type_key, currency, description, restriction, donor_party_id,
              uses, spend_from, spend_by, created_by, updated_by),
      UPDATE (name, code, type_key, currency, description, restriction, donor_party_id, uses,
              spend_from, spend_by, closed_at, updated_by)
   ON funds.fund TO app_api;

-- Nothing new draws on a closed fund.
CREATE FUNCTION funds.check_allocation()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF EXISTS (SELECT FROM funds.fund f
              WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.fund_id
                AND f.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Nothing new draws on a closed fund.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'allocation_fund_closed';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_allocation BEFORE INSERT ON funds.allocation
  FOR EACH ROW EXECUTE FUNCTION funds.check_allocation();

-- Subject access, which the worker answers, includes the funds a person gave.
GRANT SELECT ON funds.fund TO app_worker;

-- The warehouse reads names, codes, dates and amounts: never a donor, a
-- description, a restriction, a note or a reason.
GRANT SELECT (tenant_id, id, name, starts_on, ends_on, closed_at) ON funds.period TO app_warehouse;
GRANT SELECT (tenant_id, id, types, warn_days) ON funds.settings TO app_warehouse;
GRANT SELECT (tenant_id, id, name, code, type_key, currency, uses, spend_from, spend_by, closed_at,
              created_at)
   ON funds.fund TO app_warehouse;
GRANT SELECT (tenant_id, id, fund_id, period_id, amount_minor, currency) ON funds.budget
   TO app_warehouse;
GRANT SELECT (tenant_id, id, fund_id, source_module, source_kind, source_id, amount_minor, currency,
              created_at)
   ON funds.allocation TO app_warehouse;
GRANT SELECT (tenant_id, id, from_fund_id, from_period_id, to_fund_id, to_period_id, amount_minor,
              currency, status, settled_at, created_at)
   ON funds.budget_move TO app_warehouse;
