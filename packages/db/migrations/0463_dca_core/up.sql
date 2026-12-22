-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0463, up: the dca schema (ADR 0016, ADR 0074, issue 395): a
-- charity's own work beside its grants. Lists and caps copy the contracts
-- in modules/dca/src/contracts; test/dca/contracts.test.ts reads them back.
--
-- - dca.settings: the organisation's own kinds, stages, roles, cost
--   categories, charitable activities and buying rules.
-- - dca.project, with its milestones, team, partners, budget lines and the
--   costs recorded against them.
-- - dca.purchase, dca.quote and dca.purchase_approval: what is wanted, what
--   suppliers offered, and the one chosen, approved by someone other than
--   whoever asked (ADR 0038).
-- - dca.contract and dca.contract_payment: what was agreed with a supplier
--   and when it is paid. Payments may pay it, and answers for whether it did.
-- - dca.document: a file kept with a project, a purchase or a contract.
-- - dca.support: help given to a grantee beside its money.
-- - dca.shared_cost: a cost of the whole organisation for a year, which the
--   report shares between its charitable activities.
--
-- Nothing here is a ledger (ADR 0041). No total is stored: what a project
-- has used and has still to pay is worked out from these rows each time.
-- An amount is positive whole minor units in its project's currency.
--
-- A grant, a programme, a fund and an Impact framework belong to other
-- tools, so each is named by its id with no foreign key (ADR 0016).
--
-- Every table is a tenant table under app.enable_tenant_rls(), with column
-- grants. Times come from the database. The migration writes no audit
-- event: the server writes them with the actor from the session (rule 4).

CREATE SCHEMA dca AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA dca FROM PUBLIC;
GRANT USAGE ON SCHEMA dca TO app_api, app_worker, app_warehouse;

-- One row for each tenant that has changed what ships. The API checks each
-- entry and keeps every key once saved; the database checks the shape only.
CREATE TABLE dca.settings (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  words jsonb NOT NULL
    CONSTRAINT settings_words CHECK (
      jsonb_typeof(words) = 'object' AND octet_length(words::text) <= 131072),
  buying_rules jsonb NOT NULL
    CONSTRAINT settings_buying_rules CHECK (
      jsonb_typeof(buying_rules) = 'array' AND jsonb_array_length(buying_rules) BETWEEN 1 AND 10
      AND octet_length(buying_rules::text) <= 16384),
  -- Which charitable activity each programme's grants are reported under.
  programme_activities jsonb NOT NULL DEFAULT '{}'
    CONSTRAINT settings_programme_activities CHECK (
      jsonb_typeof(programme_activities) = 'object'
      AND octet_length(programme_activities::text) <= 65536),
  warn_days integer NOT NULL CONSTRAINT settings_warn_days CHECK (warn_days BETWEEN 1 AND 365),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT settings_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('dca.settings');
SELECT app.deny_command('dca.settings', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON dca.settings
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, words, buying_rules, programme_activities, warn_days, updated_by),
      UPDATE (words, buying_rules, programme_activities, warn_days, updated_by)
   ON dca.settings TO app_api;

-- A piece of the charity's own work. Its kind, stage and charitable
-- activity are keys of the tenant's own lists.
CREATE TABLE dca.project (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL
    CONSTRAINT project_reference CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  name text NOT NULL
    CONSTRAINT project_name_length CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT project_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  summary text NOT NULL DEFAULT ''
    CONSTRAINT project_summary_length CHECK (char_length(summary) BETWEEN 0 AND 4000)
    CONSTRAINT project_summary_text CHECK (summary !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  kind_key text NOT NULL CONSTRAINT project_kind CHECK (kind_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  stage_key text NOT NULL CONSTRAINT project_stage CHECK (stage_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  activity_key text CONSTRAINT project_activity CHECK (activity_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  lead_id uuid,
  starts_on date CONSTRAINT project_starts CHECK (starts_on >= DATE '2000-01-01'),
  ends_on date CONSTRAINT project_ends CHECK (ends_on < DATE '2101-01-01'),
  currency text NOT NULL CONSTRAINT project_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- The Impact frameworks its outcomes are reported against.
  framework_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[]
    CONSTRAINT project_frameworks CHECK (
      cardinality(framework_ids) <= 10 AND array_position(framework_ids, NULL) IS NULL),
  -- What came of it, written when it is closed.
  close_note text NOT NULL DEFAULT ''
    CONSTRAINT project_close_note_length CHECK (char_length(close_note) BETWEEN 0 AND 4000)
    CONSTRAINT project_close_note_text CHECK (close_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, currency),
  CONSTRAINT project_reference_once UNIQUE (tenant_id, reference),
  CONSTRAINT project_dates CHECK (ends_on >= starts_on),
  CONSTRAINT project_closed CHECK ((closed_at IS NULL) = (closed_by IS NULL)),
  FOREIGN KEY (tenant_id, lead_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, closed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX project_open ON dca.project (tenant_id, name) WHERE closed_at IS NULL;
CREATE INDEX project_lead ON dca.project (tenant_id, lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX project_closed_by ON dca.project (tenant_id, closed_by) WHERE closed_by IS NOT NULL;
CREATE INDEX project_created_by ON dca.project (tenant_id, created_by);
CREATE INDEX project_updated_by ON dca.project (tenant_id, updated_by);
SELECT app.enable_tenant_rls('dca.project');
SELECT app.deny_command('dca.project', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.project
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON dca.project
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- A row under a project is added, changed or taken out only while the
-- project is open. A project this session cannot see is left to the
-- foreign keys, and to row-level security, to refuse.
CREATE FUNCTION dca.check_project_open()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  project uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;
BEGIN
  PERFORM FROM dca.project p
    WHERE p.tenant_id = tenant AND p.id = project AND p.closed_at IS NOT NULL;
  IF FOUND THEN
    RAISE EXCEPTION 'A closed project does not change. Open it again first.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_is_closed';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$function$;

CREATE TABLE dca.milestone (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  name text NOT NULL
    CONSTRAINT milestone_name_length CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT milestone_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  due_on date NOT NULL
    CONSTRAINT milestone_due CHECK (due_on >= DATE '2000-01-01' AND due_on < DATE '2101-01-01'),
  done_on date CONSTRAINT milestone_done CHECK (done_on >= DATE '2000-01-01'),
  note text NOT NULL DEFAULT ''
    CONSTRAINT milestone_note_length CHECK (char_length(note) BETWEEN 0 AND 2000)
    CONSTRAINT milestone_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES dca.project (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX milestone_project ON dca.milestone (tenant_id, project_id, due_on);
CREATE INDEX milestone_waiting ON dca.milestone (tenant_id, due_on) WHERE done_on IS NULL;
CREATE INDEX milestone_created_by ON dca.milestone (tenant_id, created_by);
CREATE INDEX milestone_updated_by ON dca.milestone (tenant_id, updated_by);
SELECT app.enable_tenant_rls('dca.milestone');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.milestone
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON dca.milestone
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER check_project_open BEFORE INSERT OR UPDATE OR DELETE ON dca.milestone
  FOR EACH ROW EXECUTE FUNCTION dca.check_project_open();
GRANT SELECT, DELETE,
      INSERT (tenant_id, project_id, name, due_on, done_on, note, created_by, updated_by),
      UPDATE (name, due_on, done_on, note, updated_by)
   ON dca.milestone TO app_api;

-- A member of staff on the project, for as long as they are on it.
CREATE TABLE dca.team_member (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  role_key text NOT NULL CONSTRAINT team_member_role CHECK (role_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  from_on date,
  to_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT team_member_once UNIQUE (tenant_id, project_id, membership_id, role_key),
  CONSTRAINT team_member_dates CHECK (to_on >= from_on),
  FOREIGN KEY (tenant_id, project_id) REFERENCES dca.project (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX team_member_member ON dca.team_member (tenant_id, membership_id);
CREATE INDEX team_member_created_by ON dca.team_member (tenant_id, created_by);
SELECT app.enable_tenant_rls('dca.team_member');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.team_member
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER check_project_open BEFORE INSERT OR UPDATE OR DELETE ON dca.team_member
  FOR EACH ROW EXECUTE FUNCTION dca.check_project_open();
GRANT SELECT, DELETE,
      INSERT (tenant_id, project_id, membership_id, role_key, from_on, to_on, created_by),
      UPDATE (role_key, from_on, to_on)
   ON dca.team_member TO app_api;

-- An organisation or person outside the staff who works on the project,
-- from the shared record.
CREATE TABLE dca.partner (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  party_id uuid NOT NULL,
  role_key text NOT NULL CONSTRAINT partner_role CHECK (role_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  note text NOT NULL DEFAULT ''
    CONSTRAINT partner_note_length CHECK (char_length(note) BETWEEN 0 AND 2000)
    CONSTRAINT partner_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  from_on date,
  to_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT partner_once UNIQUE (tenant_id, project_id, party_id, role_key),
  CONSTRAINT partner_dates CHECK (to_on >= from_on),
  FOREIGN KEY (tenant_id, project_id) REFERENCES dca.project (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX partner_party ON dca.partner (tenant_id, party_id);
CREATE INDEX partner_created_by ON dca.partner (tenant_id, created_by);
SELECT app.enable_tenant_rls('dca.partner');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.partner
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF party_id ON dca.partner
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('party_id');
-- An erasure empties the note, and nobody writes another.
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF note ON dca.partner
  FOR EACH ROW WHEN (NEW.note <> '') EXECUTE FUNCTION party.refuse_erased_party('party_id');
-- A merge may still move a partner of a closed project to another record.
CREATE TRIGGER check_project_open BEFORE INSERT OR DELETE ON dca.partner
  FOR EACH ROW EXECUTE FUNCTION dca.check_project_open();
GRANT SELECT, DELETE,
      INSERT (tenant_id, project_id, party_id, role_key, note, from_on, to_on, created_by),
      UPDATE (party_id, role_key, note, from_on, to_on)
   ON dca.partner TO app_api;

-- What the project is planned to cost, line by line.
CREATE TABLE dca.budget_line (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  category_key text NOT NULL
    CONSTRAINT budget_line_category CHECK (category_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  description text NOT NULL DEFAULT ''
    CONSTRAINT budget_line_description_length CHECK (char_length(description) BETWEEN 0 AND 200)
    CONSTRAINT budget_line_description_text CHECK (description !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  amount_minor bigint NOT NULL
    CONSTRAINT budget_line_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  position integer NOT NULL CONSTRAINT budget_line_position CHECK (position BETWEEN 0 AND 999),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES dca.project (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX budget_line_project ON dca.budget_line (tenant_id, project_id, position);
CREATE INDEX budget_line_created_by ON dca.budget_line (tenant_id, created_by);
SELECT app.enable_tenant_rls('dca.budget_line');
-- The server replaces a project's lines together, so a line is added or removed, never changed.
SELECT app.deny_command('dca.budget_line', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.budget_line
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER check_project_open BEFORE INSERT OR DELETE ON dca.budget_line
  FOR EACH ROW EXECUTE FUNCTION dca.check_project_open();
GRANT SELECT, DELETE,
      INSERT (tenant_id, project_id, category_key, description, amount_minor, position, created_by)
   ON dca.budget_line TO app_api;

-- What a project cost, copied from the accounts by a person: staff time,
-- travel, anything not paid under a contract below. One recorded in error
-- is voided, never deleted.
CREATE TABLE dca.cost (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  category_key text NOT NULL
    CONSTRAINT cost_category CHECK (category_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  description text NOT NULL
    CONSTRAINT cost_description_length CHECK (char_length(description) BETWEEN 1 AND 200)
    CONSTRAINT cost_description_text CHECK (description !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  spent_on date NOT NULL CONSTRAINT cost_spent_on CHECK (spent_on >= DATE '2000-01-01'),
  amount_minor bigint NOT NULL
    CONSTRAINT cost_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  -- What the accounts know it by.
  reference text CONSTRAINT cost_reference CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  status text NOT NULL DEFAULT 'recorded'
    CONSTRAINT cost_status CHECK (status IN ('recorded', 'voided')),
  voided_at timestamptz,
  voided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT cost_voided CHECK (
    (status = 'voided') = (voided_at IS NOT NULL) AND (voided_at IS NULL) = (voided_by IS NULL)),
  FOREIGN KEY (tenant_id, project_id) REFERENCES dca.project (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, voided_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX cost_project ON dca.cost (tenant_id, project_id, spent_on DESC, id);
CREATE INDEX cost_voided_by ON dca.cost (tenant_id, voided_by) WHERE voided_by IS NOT NULL;
CREATE INDEX cost_created_by ON dca.cost (tenant_id, created_by);
SELECT app.enable_tenant_rls('dca.cost');
SELECT app.deny_command('dca.cost', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.cost
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER check_project_open BEFORE INSERT OR UPDATE ON dca.cost
  FOR EACH ROW EXECUTE FUNCTION dca.check_project_open();

CREATE FUNCTION dca.check_cost_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'voided' OR NEW.status <> 'voided' THEN
    RAISE EXCEPTION 'A cost only changes by being taken out, once.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'cost_fixed';
  END IF;
  NEW.voided_at := pg_catalog.now();
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_cost_change BEFORE UPDATE ON dca.cost
  FOR EACH ROW EXECUTE FUNCTION dca.check_cost_change();
GRANT SELECT,
      INSERT (tenant_id, project_id, category_key, description, spent_on, amount_minor, reference,
              created_by),
      UPDATE (status, voided_at, voided_by)
   ON dca.cost TO app_api;

-- Something the project needs to buy.
CREATE TABLE dca.purchase (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  title text NOT NULL
    CONSTRAINT purchase_title_length CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT purchase_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  need text NOT NULL DEFAULT ''
    CONSTRAINT purchase_need_length CHECK (char_length(need) BETWEEN 0 AND 4000)
    CONSTRAINT purchase_need_text CHECK (need !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  category_key text NOT NULL
    CONSTRAINT purchase_category CHECK (category_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  estimate_minor bigint NOT NULL
    CONSTRAINT purchase_estimate CHECK (estimate_minor BETWEEN 1 AND 100000000000),
  needed_by date,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text NOT NULL DEFAULT ''
    CONSTRAINT purchase_cancel_reason_length CHECK (char_length(cancel_reason) BETWEEN 0 AND 1000)
    CONSTRAINT purchase_cancel_reason_text CHECK (cancel_reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, project_id, id),
  CONSTRAINT purchase_cancelled CHECK (
    (cancelled_at IS NULL) = (cancelled_by IS NULL)
    AND (cancelled_at IS NULL) = (cancel_reason = '')),
  FOREIGN KEY (tenant_id, project_id) REFERENCES dca.project (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, cancelled_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX purchase_recent ON dca.purchase (tenant_id, created_at DESC, id);
CREATE INDEX purchase_cancelled_by ON dca.purchase (tenant_id, cancelled_by)
  WHERE cancelled_by IS NOT NULL;
CREATE INDEX purchase_created_by ON dca.purchase (tenant_id, created_by);
CREATE INDEX purchase_updated_by ON dca.purchase (tenant_id, updated_by);
SELECT app.enable_tenant_rls('dca.purchase');
SELECT app.deny_command('dca.purchase', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.purchase
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON dca.purchase
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER check_project_open BEFORE INSERT OR UPDATE ON dca.purchase
  FOR EACH ROW EXECUTE FUNCTION dca.check_project_open();

-- What a supplier offered to do it for.
CREATE TABLE dca.quote (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL,
  supplier_party_id uuid NOT NULL,
  amount_minor bigint NOT NULL
    CONSTRAINT quote_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  received_on date NOT NULL CONSTRAINT quote_received CHECK (received_on >= DATE '2000-01-01'),
  valid_until date,
  note text NOT NULL DEFAULT ''
    CONSTRAINT quote_note_length CHECK (char_length(note) BETWEEN 0 AND 2000)
    CONSTRAINT quote_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, purchase_id, id),
  CONSTRAINT quote_dates CHECK (valid_until >= received_on),
  FOREIGN KEY (tenant_id, purchase_id) REFERENCES dca.purchase (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, supplier_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX quote_supplier ON dca.quote (tenant_id, supplier_party_id);
CREATE INDEX quote_created_by ON dca.quote (tenant_id, created_by);
SELECT app.enable_tenant_rls('dca.quote');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.quote
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF supplier_party_id ON dca.quote
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('supplier_party_id');
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF note ON dca.quote
  FOR EACH ROW WHEN (NEW.note <> '') EXECUTE FUNCTION party.refuse_erased_party('supplier_party_id');

-- One member asks for a quote to be accepted, and others approve it. What
-- was asked never changes: the amount, how many quotes there were and how
-- many the organisation's rules wanted then.
CREATE TABLE dca.purchase_approval (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL,
  quote_id uuid NOT NULL,
  amount_minor bigint NOT NULL
    CONSTRAINT purchase_approval_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  quotes_held integer NOT NULL
    CONSTRAINT purchase_approval_held CHECK (quotes_held BETWEEN 1 AND 1000),
  quotes_wanted integer NOT NULL
    CONSTRAINT purchase_approval_wanted CHECK (quotes_wanted BETWEEN 0 AND 20),
  warnings text[] NOT NULL DEFAULT ARRAY[]::text[]
    CONSTRAINT purchase_approval_warnings CHECK (
      cardinality(warnings) <= 10 AND array_position(warnings, NULL) IS NULL
      AND array_to_string(warnings, ',') ~ '^([a-z_]{1,40}(,[a-z_]{1,40})*)?$'),
  reason text NOT NULL
    CONSTRAINT purchase_approval_reason_length CHECK (char_length(reason) BETWEEN 1 AND 2000)
    CONSTRAINT purchase_approval_reason_text CHECK (reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL DEFAULT 'requested'
    CONSTRAINT purchase_approval_status
      CHECK (status IN ('requested', 'applied', 'rejected', 'withdrawn')),
  approval_request_id uuid NOT NULL,
  definition_key text NOT NULL DEFAULT 'dca.purchase'
    CONSTRAINT purchase_approval_key CHECK (definition_key = 'dca.purchase'),
  step_id text NOT NULL DEFAULT 'approve_purchase'
    CONSTRAINT purchase_approval_step CHECK (step_id = 'approve_purchase'),
  settled_at timestamptz,
  settled_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, approval_request_id),
  CONSTRAINT purchase_approval_settled CHECK (
    (status = 'requested') = (settled_at IS NULL) AND (settled_at IS NULL) = (settled_by IS NULL)),
  FOREIGN KEY (tenant_id, purchase_id, quote_id) REFERENCES dca.quote (tenant_id, purchase_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, settled_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
-- A purchase has one ask waiting, or one approved, at a time.
CREATE UNIQUE INDEX purchase_approval_live ON dca.purchase_approval (tenant_id, purchase_id)
  WHERE status IN ('requested', 'applied');
CREATE INDEX purchase_approval_quote ON dca.purchase_approval (tenant_id, purchase_id, quote_id);
CREATE INDEX purchase_approval_created_by ON dca.purchase_approval (tenant_id, created_by);
CREATE INDEX purchase_approval_settled_by ON dca.purchase_approval (tenant_id, settled_by)
  WHERE settled_by IS NOT NULL;
SELECT app.enable_tenant_rls('dca.purchase_approval');
SELECT app.deny_command('dca.purchase_approval', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.purchase_approval
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER check_approval_link BEFORE INSERT ON dca.purchase_approval
  FOR EACH ROW EXECUTE FUNCTION app.check_approval_link();

CREATE FUNCTION dca.check_purchase_approval_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  approval text;
BEGIN
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'A settled approval does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_approval_settled_fixed';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT r.status INTO approval FROM app.approval_request r
     WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.approval_request_id;
    IF approval IS DISTINCT FROM
       (CASE NEW.status WHEN 'applied' THEN 'approved' ELSE NEW.status END) THEN
      RAISE EXCEPTION 'A purchase settles as its approval request did.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_approval_needed';
    END IF;
    NEW.settled_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_purchase_approval_change BEFORE UPDATE ON dca.purchase_approval
  FOR EACH ROW EXECUTE FUNCTION dca.check_purchase_approval_change();
GRANT SELECT,
      INSERT (tenant_id, purchase_id, quote_id, amount_minor, quotes_held, quotes_wanted, warnings,
              reason, approval_request_id, created_by),
      UPDATE (status, settled_at, settled_by)
   ON dca.purchase_approval TO app_api;

-- While an ask is waiting or approved, the purchase and its quotes stay as
-- the approver saw them. A cancelled purchase does not change.
CREATE FUNCTION dca.check_purchase_settled()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  purchase uuid;
  -- One approved and then not wanted may still be cancelled.
  cancelling boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'purchase' THEN
    purchase := NEW.id;
    IF OLD.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'A cancelled purchase does not change.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_is_cancelled';
    END IF;
    IF NEW.cancelled_at IS NOT NULL THEN
      NEW.cancelled_at := pg_catalog.now();
      cancelling := true;
    END IF;
  ELSE
    purchase := CASE WHEN TG_OP = 'DELETE' THEN OLD.purchase_id ELSE NEW.purchase_id END;
    IF EXISTS (SELECT FROM dca.purchase p
                WHERE p.tenant_id = tenant AND p.id = purchase AND p.cancelled_at IS NOT NULL) THEN
      RAISE EXCEPTION 'A cancelled purchase does not change.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_is_cancelled';
    END IF;
  END IF;
  IF EXISTS (SELECT FROM dca.purchase_approval a
              WHERE a.tenant_id = tenant AND a.purchase_id = purchase
                AND (a.status = 'requested' OR (a.status = 'applied' AND NOT cancelling))) THEN
    RAISE EXCEPTION 'A purchase stays as it is while it is waiting for approval, and once approved.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_is_settled';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_purchase_settled BEFORE UPDATE ON dca.purchase
  FOR EACH ROW EXECUTE FUNCTION dca.check_purchase_settled();
-- A quote changes only when its supplier's record is merged or erased.
CREATE TRIGGER check_purchase_settled BEFORE INSERT OR DELETE ON dca.quote
  FOR EACH ROW EXECUTE FUNCTION dca.check_purchase_settled();
GRANT SELECT,
      INSERT (tenant_id, project_id, title, need, category_key, estimate_minor, needed_by,
              created_by, updated_by),
      UPDATE (title, need, category_key, estimate_minor, needed_by, cancelled_at, cancelled_by,
              cancel_reason, updated_by)
   ON dca.purchase TO app_api;
GRANT SELECT, DELETE,
      INSERT (tenant_id, purchase_id, supplier_party_id, amount_minor, received_on, valid_until,
              note, created_by),
      UPDATE (supplier_party_id)
   ON dca.quote TO app_api;

-- What was agreed with a supplier. warnings are what a check found when it
-- was recorded, such as no approval for it, and reason is why it stands.
CREATE TABLE dca.contract (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  purchase_id uuid,
  supplier_party_id uuid NOT NULL,
  reference text NOT NULL
    CONSTRAINT contract_reference CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  title text NOT NULL
    CONSTRAINT contract_title_length CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT contract_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  category_key text NOT NULL
    CONSTRAINT contract_category CHECK (category_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  value_minor bigint NOT NULL
    CONSTRAINT contract_value CHECK (value_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT contract_currency CHECK (currency ~ '^[A-Z]{3}$'),
  signed_on date CONSTRAINT contract_signed CHECK (signed_on >= DATE '2000-01-01'),
  starts_on date NOT NULL CONSTRAINT contract_starts CHECK (starts_on >= DATE '2000-01-01'),
  ends_on date CONSTRAINT contract_ends CHECK (ends_on < DATE '2101-01-01'),
  -- How many days' notice ends it, or stops it renewing.
  notice_days integer CONSTRAINT contract_notice CHECK (notice_days BETWEEN 0 AND 730),
  renews boolean NOT NULL DEFAULT false,
  warnings text[] NOT NULL DEFAULT ARRAY[]::text[]
    CONSTRAINT contract_warnings CHECK (
      cardinality(warnings) <= 10 AND array_position(warnings, NULL) IS NULL
      AND array_to_string(warnings, ',') ~ '^([a-z_]{1,40}(,[a-z_]{1,40})*)?$'),
  reason text NOT NULL DEFAULT ''
    CONSTRAINT contract_reason_length CHECK (char_length(reason) BETWEEN 0 AND 2000)
    CONSTRAINT contract_reason_text CHECK (reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  ended_on date,
  end_note text NOT NULL DEFAULT ''
    CONSTRAINT contract_end_note_length CHECK (char_length(end_note) BETWEEN 0 AND 2000)
    CONSTRAINT contract_end_note_text CHECK (end_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT contract_reference_once UNIQUE (tenant_id, reference),
  CONSTRAINT contract_dates CHECK (ends_on >= starts_on),
  CONSTRAINT contract_reasoned CHECK (cardinality(warnings) = 0 OR reason <> ''),
  CONSTRAINT contract_end_reasoned CHECK (ended_on IS NOT NULL OR end_note = ''),
  -- A contract is in its project's currency, which then cannot change.
  FOREIGN KEY (tenant_id, project_id, currency) REFERENCES dca.project (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, project_id, purchase_id) REFERENCES dca.purchase (tenant_id, project_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, supplier_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX contract_purchase_once ON dca.contract (tenant_id, purchase_id)
  WHERE purchase_id IS NOT NULL;
CREATE INDEX contract_project ON dca.contract (tenant_id, project_id, purchase_id);
CREATE INDEX contract_supplier ON dca.contract (tenant_id, supplier_party_id);
CREATE INDEX contract_live ON dca.contract (tenant_id, ends_on) WHERE ended_on IS NULL;
CREATE INDEX contract_created_by ON dca.contract (tenant_id, created_by);
CREATE INDEX contract_updated_by ON dca.contract (tenant_id, updated_by);
SELECT app.enable_tenant_rls('dca.contract');
SELECT app.deny_command('dca.contract', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.contract
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON dca.contract
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF supplier_party_id ON dca.contract
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('supplier_party_id');

-- When the contract is paid. `asked` went to Payments, which answers for
-- whether it was paid; `paid` was paid some other way and is recorded here.
CREATE TABLE dca.contract_payment (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL,
  description text NOT NULL DEFAULT ''
    CONSTRAINT contract_payment_description_length CHECK (char_length(description) BETWEEN 0 AND 200)
    CONSTRAINT contract_payment_description_text CHECK (description !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  due_on date NOT NULL
    CONSTRAINT contract_payment_due
      CHECK (due_on >= DATE '2000-01-01' AND due_on < DATE '2101-01-01'),
  amount_minor bigint NOT NULL
    CONSTRAINT contract_payment_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  status text NOT NULL DEFAULT 'planned'
    CONSTRAINT contract_payment_status CHECK (status IN ('planned', 'asked', 'paid')),
  paid_on date CONSTRAINT contract_payment_paid_on CHECK (paid_on >= DATE '2000-01-01'),
  reference text
    CONSTRAINT contract_payment_reference CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9 ./_:#-]{0,59}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT contract_payment_shape CHECK (
    (status = 'paid') = (paid_on IS NOT NULL) AND (status = 'paid' OR reference IS NULL)),
  FOREIGN KEY (tenant_id, contract_id) REFERENCES dca.contract (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX contract_payment_contract ON dca.contract_payment (tenant_id, contract_id, due_on);
CREATE INDEX contract_payment_waiting ON dca.contract_payment (tenant_id, due_on)
  WHERE status <> 'paid';
CREATE INDEX contract_payment_created_by ON dca.contract_payment (tenant_id, created_by);
CREATE INDEX contract_payment_updated_by ON dca.contract_payment (tenant_id, updated_by);
SELECT app.enable_tenant_rls('dca.contract_payment');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.contract_payment
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON dca.contract_payment
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- A contract's payments never come to more than it is worth. The lock on
-- the contract makes two members adding at once wait for each other. Only a
-- planned payment changes its amount or is taken out.
CREATE FUNCTION dca.check_contract_payment()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  worth bigint;
  planned numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'planned' THEN
      RAISE EXCEPTION 'Only a payment still planned is taken out.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_payment_not_planned';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'A payment belongs to the tenant of this session.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status <> 'planned'
     AND (NEW.amount_minor, NEW.due_on) IS DISTINCT FROM (OLD.amount_minor, OLD.due_on) THEN
    RAISE EXCEPTION 'Only a payment still planned changes its date or amount.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_payment_not_planned';
  END IF;
  SELECT c.value_minor INTO worth FROM dca.contract c
   WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.contract_id FOR UPDATE;
  IF NOT FOUND THEN
    -- The foreign key refuses it.
    RETURN NEW;
  END IF;
  SELECT coalesce(sum(p.amount_minor), 0) INTO planned FROM dca.contract_payment p
   WHERE p.tenant_id = NEW.tenant_id AND p.contract_id = NEW.contract_id AND p.id <> NEW.id;
  IF planned + NEW.amount_minor > worth THEN
    RAISE EXCEPTION 'The payments come to more than the contract is worth.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_payment_over';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_contract_payment BEFORE INSERT OR UPDATE OR DELETE ON dca.contract_payment
  FOR EACH ROW EXECUTE FUNCTION dca.check_contract_payment();
GRANT SELECT, DELETE,
      INSERT (tenant_id, contract_id, description, due_on, amount_minor, status, paid_on, reference,
              created_by, updated_by),
      UPDATE (description, due_on, amount_minor, status, paid_on, reference, updated_by)
   ON dca.contract_payment TO app_api;

CREATE FUNCTION dca.check_contract()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (SELECT coalesce(sum(p.amount_minor), 0) FROM dca.contract_payment p
       WHERE p.tenant_id = NEW.tenant_id AND p.contract_id = NEW.id) > NEW.value_minor THEN
    RAISE EXCEPTION 'The payments come to more than the contract is worth.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_payment_over';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_contract BEFORE UPDATE OF value_minor ON dca.contract
  FOR EACH ROW EXECUTE FUNCTION dca.check_contract();
GRANT SELECT,
      INSERT (tenant_id, project_id, purchase_id, supplier_party_id, reference, title, category_key,
              value_minor, currency, signed_on, starts_on, ends_on, notice_days, renews, warnings,
              reason, created_by, updated_by),
      UPDATE (supplier_party_id, reference, title, category_key, value_minor, signed_on, starts_on,
              ends_on, notice_days, renews, warnings, reason, ended_on, end_note, updated_by)
   ON dca.contract TO app_api;

-- A project closes only with nothing half bought and no contract running,
-- and takes the database's time. A closed one changes only to open again.
CREATE FUNCTION dca.check_project()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.closed_at IS NOT NULL AND NEW.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'A closed project does not change. Open it again first.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_is_closed';
  END IF;
  IF NEW.closed_at IS NOT NULL THEN
    IF EXISTS (SELECT FROM dca.contract c
                WHERE c.tenant_id = NEW.tenant_id AND c.project_id = NEW.id
                  AND c.ended_on IS NULL)
       OR EXISTS (SELECT FROM dca.purchase p
                    JOIN dca.purchase_approval a
                      ON a.tenant_id = p.tenant_id AND a.purchase_id = p.id
                   WHERE p.tenant_id = NEW.tenant_id AND p.project_id = NEW.id
                     AND a.status = 'requested') THEN
      RAISE EXCEPTION 'A project with a contract running or a purchase waiting does not close.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'project_unfinished';
    END IF;
    NEW.closed_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_project BEFORE UPDATE ON dca.project
  FOR EACH ROW EXECUTE FUNCTION dca.check_project();
GRANT SELECT,
      INSERT (tenant_id, reference, name, summary, kind_key, stage_key, activity_key, lead_id,
              starts_on, ends_on, currency, framework_ids, created_by, updated_by),
      UPDATE (reference, name, summary, kind_key, stage_key, activity_key, lead_id, starts_on,
              ends_on, framework_ids, close_note, closed_at, closed_by, updated_by)
   ON dca.project TO app_api;

-- A join's triggers link a clean file when its row is added and release it
-- when the row goes (ADR 0030, "One file, one link").
CREATE FUNCTION dca.link_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM app.link_file(NEW.file_id);
  ELSE
    PERFORM app.release_file(OLD.file_id);
  END IF;
  RETURN NULL;
END
$function$;

-- A signed contract, a quote or any other file kept with the project.
CREATE TABLE dca.document (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  purchase_id uuid,
  contract_id uuid,
  file_id uuid NOT NULL,
  title text NOT NULL
    CONSTRAINT document_title_length CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT document_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_id),
  CONSTRAINT document_one_home CHECK (num_nonnulls(purchase_id, contract_id) <= 1),
  FOREIGN KEY (tenant_id, project_id) REFERENCES dca.project (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, project_id, purchase_id) REFERENCES dca.purchase (tenant_id, project_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, contract_id) REFERENCES dca.contract (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX document_project ON dca.document (tenant_id, project_id, purchase_id);
CREATE INDEX document_contract ON dca.document (tenant_id, contract_id) WHERE contract_id IS NOT NULL;
CREATE INDEX document_created_by ON dca.document (tenant_id, created_by);
SELECT app.enable_tenant_rls('dca.document');
SELECT app.deny_command('dca.document', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.document
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER link_file AFTER INSERT OR DELETE ON dca.document
  FOR EACH ROW EXECUTE FUNCTION dca.link_file();
GRANT SELECT, DELETE,
      INSERT (tenant_id, project_id, purchase_id, contract_id, file_id, title, created_by)
   ON dca.document TO app_api;

-- Help given to a grantee beside its money. The grant, where there is one,
-- is named by its id.
CREATE TABLE dca.support (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grantee_party_id uuid NOT NULL,
  grant_id uuid,
  project_id uuid,
  kind_key text NOT NULL CONSTRAINT support_kind CHECK (kind_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  given_on date NOT NULL CONSTRAINT support_given CHECK (given_on >= DATE '2000-01-01'),
  -- The staff time it took.
  minutes integer CONSTRAINT support_minutes CHECK (minutes BETWEEN 1 AND 100000),
  given_by uuid NOT NULL,
  -- Emptied when a grantee who is a person is erased.
  note text NOT NULL
    CONSTRAINT support_note_length CHECK (char_length(note) BETWEEN 0 AND 4000)
    CONSTRAINT support_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, grantee_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, project_id) REFERENCES dca.project (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, given_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX support_recent ON dca.support (tenant_id, given_on DESC, id);
CREATE INDEX support_grantee ON dca.support (tenant_id, grantee_party_id);
CREATE INDEX support_grant ON dca.support (tenant_id, grant_id) WHERE grant_id IS NOT NULL;
CREATE INDEX support_project ON dca.support (tenant_id, project_id) WHERE project_id IS NOT NULL;
CREATE INDEX support_given_by ON dca.support (tenant_id, given_by);
CREATE INDEX support_created_by ON dca.support (tenant_id, created_by);
CREATE INDEX support_updated_by ON dca.support (tenant_id, updated_by);
SELECT app.enable_tenant_rls('dca.support');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.support
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON dca.support
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF grantee_party_id ON dca.support
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('grantee_party_id');
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF note ON dca.support
  FOR EACH ROW WHEN (NEW.note <> '') EXECUTE FUNCTION party.refuse_erased_party('grantee_party_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, grantee_party_id, grant_id, project_id, kind_key, given_on, minutes,
              given_by, note, created_by, updated_by),
      UPDATE (grantee_party_id, grant_id, project_id, kind_key, given_on, minutes, given_by, note,
              updated_by)
   ON dca.support TO app_api;

-- A cost that belongs to no one project, such as finance staff or rent, for
-- a year. The report shares it between the charitable activities by its
-- basis: in proportion to all they cost, to the direct work alone or to the
-- grants alone, or in equal parts.
CREATE TABLE dca.shared_cost (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
    CONSTRAINT shared_cost_name_length CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT shared_cost_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  year_starts_on date NOT NULL
    CONSTRAINT shared_cost_year CHECK (
      extract(day FROM year_starts_on) = 1 AND year_starts_on >= DATE '2000-01-01'
      AND year_starts_on < DATE '2101-01-01'),
  amount_minor bigint NOT NULL
    CONSTRAINT shared_cost_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT shared_cost_currency CHECK (currency ~ '^[A-Z]{3}$'),
  basis text NOT NULL CONSTRAINT shared_cost_basis CHECK (basis IN ('all', 'direct', 'grants', 'even')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT shared_cost_once UNIQUE (tenant_id, year_starts_on, name),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX shared_cost_created_by ON dca.shared_cost (tenant_id, created_by);
CREATE INDEX shared_cost_updated_by ON dca.shared_cost (tenant_id, updated_by);
SELECT app.enable_tenant_rls('dca.shared_cost');
CREATE TRIGGER set_created_at BEFORE INSERT ON dca.shared_cost
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON dca.shared_cost
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, name, year_starts_on, amount_minor, currency, basis, created_by, updated_by),
      UPDATE (name, amount_minor, basis, updated_by)
   ON dca.shared_cost TO app_api;

-- A task on a project (migration 0305).
CREATE TABLE dca.project_task (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  project_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT project_task_once UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES app.task (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, project_id) REFERENCES dca.project (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX project_task_project ON dca.project_task (tenant_id, project_id);
SELECT app.enable_tenant_rls('dca.project_task');
SELECT app.deny_command('dca.project_task', 'UPDATE');
SELECT app.deny_command('dca.project_task', 'DELETE');
GRANT SELECT, INSERT (tenant_id, task_id, project_id) ON dca.project_task TO app_api;

-- Subject access, which the worker answers, includes the partners,
-- suppliers and grantees who are people, and what was recorded about them.
GRANT SELECT ON dca.project, dca.partner, dca.quote, dca.purchase_approval, dca.contract,
  dca.contract_payment, dca.support
  TO app_worker;
-- An erasure, which the worker also runs, empties the notes about them.
GRANT UPDATE (note) ON dca.partner, dca.quote, dca.support TO app_worker;

-- The warehouse reads names of work, codes, dates and amounts: never a
-- note, a reason or what was said to a grantee.
GRANT SELECT (tenant_id, words) ON dca.settings TO app_warehouse;
GRANT SELECT (tenant_id, id, reference, name, kind_key, stage_key, activity_key, starts_on, ends_on,
              currency, closed_at, created_at)
   ON dca.project TO app_warehouse;
GRANT SELECT (tenant_id, id, project_id, name, due_on, done_on) ON dca.milestone TO app_warehouse;
GRANT SELECT (tenant_id, id, project_id, party_id, role_key, from_on, to_on)
   ON dca.partner TO app_warehouse;
GRANT SELECT (tenant_id, id, project_id, category_key, amount_minor) ON dca.budget_line
   TO app_warehouse;
GRANT SELECT (tenant_id, id, project_id, category_key, spent_on, amount_minor, status, created_at)
   ON dca.cost TO app_warehouse;
GRANT SELECT (tenant_id, id, project_id, purchase_id, supplier_party_id, reference, title,
              category_key, value_minor, currency, signed_on, starts_on, ends_on, ended_on,
              created_at)
   ON dca.contract TO app_warehouse;
GRANT SELECT (tenant_id, id, contract_id, due_on, amount_minor, status, paid_on)
   ON dca.contract_payment TO app_warehouse;
GRANT SELECT (tenant_id, id, grantee_party_id, grant_id, project_id, kind_key, given_on, minutes)
   ON dca.support TO app_warehouse;
