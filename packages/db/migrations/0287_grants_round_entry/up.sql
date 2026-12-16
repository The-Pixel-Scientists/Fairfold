-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0287, up: who may enter a round (#194).
--
-- grants.round_entry holds a round's entry rules, where it has any: whether
-- any organisation may apply or only those invited; the round of
-- expressions of interest that feeds it, whose accepted entries are invited
-- without being listed one by one; and how many months an organisation
-- declined in the same programme waits before it applies again. A round
-- with no row is open to all, as every round was before.
--
-- grants.round_invitation lists the organisations staff invite, each with
-- an optional note for the team. An invitation is revoked, never deleted,
-- so the round keeps who was asked. A party merge moves an invitation to
-- the survivor (ADR 0025); the server refuses the same organisation twice,
-- so the table has no unique key on the party, as a merge may leave two.
--
-- An application's link to its expression of interest, and to an earlier
-- application it resubmits, is read from these rules and the applications
-- themselves, so nothing more is stored. Every row is the tenant's own,
-- under row-level security.

CREATE TABLE grants.round_entry (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL,
  access text NOT NULL DEFAULT 'open' CHECK (access IN ('open', 'invited')),
  interest_round_id uuid,
  reapply_after_months integer CHECK (reapply_after_months BETWEEN 1 AND 120),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, round_id),
  CONSTRAINT round_entry_not_itself CHECK (interest_round_id IS DISTINCT FROM round_id),
  FOREIGN KEY (tenant_id, round_id) REFERENCES grants.round (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, interest_round_id) REFERENCES grants.round (tenant_id, id)
    ON DELETE SET NULL (interest_round_id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX round_entry_interest_round ON grants.round_entry (tenant_id, interest_round_id)
  WHERE interest_round_id IS NOT NULL;
CREATE INDEX round_entry_created_by ON grants.round_entry (tenant_id, created_by);
CREATE INDEX round_entry_updated_by ON grants.round_entry (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.round_entry');
SELECT app.deny_command('grants.round_entry', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.round_entry
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.round_entry
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, round_id, access, interest_round_id, reapply_after_months, created_by,
              updated_by),
      UPDATE (access, interest_round_id, reapply_after_months, updated_by)
   ON grants.round_entry TO app_api;

CREATE TABLE grants.round_invitation (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  invited_by uuid NOT NULL,
  invited_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid,
  revoked_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT round_invitation_revoked CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
  FOREIGN KEY (tenant_id, round_id) REFERENCES grants.round (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, organisation_id) REFERENCES party.organisation (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, invited_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, revoked_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX round_invitation_round ON grants.round_invitation (tenant_id, round_id);
CREATE INDEX round_invitation_organisation ON grants.round_invitation (tenant_id, organisation_id);
CREATE INDEX round_invitation_invited_by ON grants.round_invitation (tenant_id, invited_by);
CREATE INDEX round_invitation_revoked_by ON grants.round_invitation (tenant_id, revoked_by)
  WHERE revoked_by IS NOT NULL;
SELECT app.enable_tenant_rls('grants.round_invitation');
SELECT app.deny_command('grants.round_invitation', 'DELETE');
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id
  ON grants.round_invitation
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');
GRANT SELECT,
      INSERT (tenant_id, round_id, organisation_id, note, invited_by),
      UPDATE (organisation_id, note, revoked_by, revoked_at)
   ON grants.round_invitation TO app_api;

-- A round only invited organisations may enter is not listed before
-- sign-in. grants.public_open_rounds(slug) is otherwise as migration 0122
-- wrote it; its owner may read three columns of round_entry for the check.
-- Every right is listed in test/catalogue/grants.ts.
GRANT SELECT (tenant_id, round_id, access) ON grants.round_entry
   TO owner_grants_public_open_rounds;
CREATE POLICY public_open_rounds_select ON grants.round_entry FOR SELECT
  TO owner_grants_public_open_rounds USING (true);

-- Replaced as its owner, so it keeps its owner and grants (ADR 0023).
GRANT CREATE ON SCHEMA grants TO owner_grants_public_open_rounds;
SET LOCAL ROLE owner_grants_public_open_rounds;

CREATE OR REPLACE FUNCTION grants.public_open_rounds(slug text)
  RETURNS TABLE (
    round_id uuid,
    programme_title text,
    programme_summary text,
    round_title text,
    opens_at timestamptz,
    closes_at timestamptz,
    timezone text,
    award_min_minor bigint,
    award_max_minor bigint,
    currency text,
    eligibility jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT r.id, p.title, p.summary, r.title, r.opens_at, r.closes_at, r.timezone,
         r.award_min_minor, r.award_max_minor, r.currency,
         COALESCE((
           SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                    'label', pg_catalog.left(e.field ->> 'label', 500),
                    'explanation',
                    pg_catalog.left(e.field -> 'eligibility' ->> 'explanation', 1000))
                    ORDER BY e.position)
             FROM pg_catalog.jsonb_path_query(f.definition,
                    'lax $.sections[*].fields[*] ? ((@.type == "single_choice" || @.type == "yes_no") && @.label.type() == "string" && @.label != "" && @.eligibility.explanation.type() == "string" && @.eligibility.explanation != "")',
                    '{}', true) WITH ORDINALITY AS e (field, position)
            WHERE e.position <= 50), '[]'::jsonb)
    FROM app.tenant AS t
    JOIN app.tenant_module AS m ON m.tenant_id = t.id
    JOIN grants.programme AS p ON p.tenant_id = t.id
    JOIN grants.round AS r ON r.tenant_id = p.tenant_id AND r.programme_id = p.id
   CROSS JOIN LATERAL (
     SELECT v.definition
       FROM grants.form_version AS v
      WHERE v.tenant_id = r.tenant_id AND v.round_id = r.id AND v.status = 'published'
        AND v.id IS DISTINCT FROM r.monitoring_form_version_id
      ORDER BY v.version DESC
      LIMIT 1) AS f
   WHERE t.slug = public_open_rounds.slug AND t.status = 'active'
     AND m.module = 'grants' AND m.enabled
     AND p.status = 'open'
     AND r.opens_at <= pg_catalog.now() AND r.closes_at > pg_catalog.now()
     AND NOT EXISTS (
       SELECT FROM grants.round_entry AS x
        WHERE x.tenant_id = r.tenant_id AND x.round_id = r.id AND x.access = 'invited')
   ORDER BY r.closes_at, r.title, r.id
   LIMIT 100;
END;

RESET ROLE;
REVOKE CREATE ON SCHEMA grants FROM owner_grants_public_open_rounds;
