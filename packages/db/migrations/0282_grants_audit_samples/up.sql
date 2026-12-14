-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0282, up: random audit samples of grants (#210).
--
-- grants.audit_sample is one draw: its title, the rules that chose the
-- grants it was drawn from (programme, year of decision, award band), how
-- many it took, the seed and the method, and how many grants were in the
-- pool. With the seed, the rules and the method anyone can draw the same
-- sample again, so it can be shown to be fair. A sample is never changed or
-- removed.
--
-- grants.audit_sample_grant is one grant the draw picked, in the order it
-- was picked, with the outcome of its audit once staff record it. Only the
-- outcome, its note and who recorded it when may change.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

CREATE TABLE grants.audit_sample (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  rules jsonb NOT NULL CHECK (jsonb_typeof(rules) = 'object'),
  method text NOT NULL CHECK (method IN ('sha256_rank_v1')),
  seed text NOT NULL CHECK (seed ~ '^[A-Za-z0-9_-]{1,64}$'),
  requested integer NOT NULL CHECK (requested BETWEEN 1 AND 1000),
  population integer NOT NULL CHECK (population >= 0),
  drawn_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, drawn_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX audit_sample_drawn_by ON grants.audit_sample (tenant_id, drawn_by);
SELECT app.enable_tenant_rls('grants.audit_sample');
SELECT app.deny_command('grants.audit_sample', 'UPDATE');
SELECT app.deny_command('grants.audit_sample', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.audit_sample
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

GRANT SELECT, INSERT (tenant_id, title, rules, method, seed, requested, population, drawn_by)
   ON grants.audit_sample TO app_api;

CREATE TABLE grants.audit_sample_grant (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sample_id uuid NOT NULL,
  application_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 1),
  outcome text NOT NULL DEFAULT 'to_do'
    CHECK (outcome IN ('to_do', 'in_progress', 'no_issues', 'issues_found', 'referred')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 4000),
  recorded_by uuid,
  recorded_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, sample_id, application_id),
  UNIQUE (tenant_id, sample_id, position),
  CONSTRAINT audit_sample_grant_recorded
    CHECK ((recorded_by IS NULL) = (recorded_at IS NULL)),
  FOREIGN KEY (tenant_id, sample_id)
    REFERENCES grants.audit_sample (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX audit_sample_grant_application
  ON grants.audit_sample_grant (tenant_id, application_id);
CREATE INDEX audit_sample_grant_recorded_by
  ON grants.audit_sample_grant (tenant_id, recorded_by);
SELECT app.enable_tenant_rls('grants.audit_sample_grant');
SELECT app.deny_command('grants.audit_sample_grant', 'DELETE');

GRANT SELECT,
      INSERT (tenant_id, sample_id, application_id, position),
      UPDATE (outcome, note, recorded_by, recorded_at)
   ON grants.audit_sample_grant TO app_api;
