-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0122, up: grants.public_open_rounds(slug) passes over a round's
-- monitoring form (migration 0121). A round's monitoring form is one of its
-- published versions, often the newest, but it is never the application
-- form, so the eligibility summary comes from the newest published version
-- that is not it, and a round whose only published version is its monitoring
-- form is not open. Otherwise as migration 0071.
--
-- The owner may read two more columns, only to make that comparison: the
-- round's monitoring_form_version_id and a form version's id. Neither is
-- returned. Every right is listed in test/catalogue/grants.ts.

GRANT SELECT (monitoring_form_version_id) ON grants.round TO owner_grants_public_open_rounds;
GRANT SELECT (id) ON grants.form_version TO owner_grants_public_open_rounds;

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
   ORDER BY r.closes_at, r.title, r.id
   LIMIT 100;
END;

RESET ROLE;
REVOKE CREATE ON SCHEMA grants FROM owner_grants_public_open_rounds;
