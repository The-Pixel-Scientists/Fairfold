-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- The voting page says which submissions on the ballot have been withdrawn
-- since the vote was set (ADR 0068). grants.public_vote is otherwise as
-- migration 0416 wrote it. Its owner may see which applications are
-- withdrawn, and nothing of any other. Every right is listed in
-- test/catalogue/grants.ts.

GRANT SELECT (tenant_id, id, status) ON grants.application TO owner_grants_public_vote;
GRANT SELECT (application_id) ON grants.vote_option TO owner_grants_public_vote;
CREATE POLICY public_vote_select ON grants.application FOR SELECT
  TO owner_grants_public_vote USING (status = 'withdrawn');

-- Replaced as its owner, so it keeps its owner and grants (ADR 0023).
GRANT CREATE ON SCHEMA grants TO owner_grants_public_vote;
SET LOCAL ROLE owner_grants_public_vote;

CREATE OR REPLACE FUNCTION grants.public_vote(slug text, vote_id uuid, key_hash bytea,
                                   OUT code text, OUT page jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH shown AS (
    SELECT v.tenant_id, v.id, v.title, v.introduction, v.eligibility, v.kind, v.max_choices,
           v.budget_minor, v.opens_at, v.closes_at, v.timezone, v.sign_up, v.postcode_areas,
           v.status, v.outcome_note, t.name AS funder, r.currency
      FROM app.tenant AS t
      JOIN app.tenant_module AS m ON m.tenant_id = t.id
      JOIN grants.vote AS v ON v.tenant_id = t.id
      JOIN grants.round AS r ON r.tenant_id = v.tenant_id AND r.id = v.round_id
     WHERE t.slug = public_vote.slug AND t.status = 'active'
       AND m.module = 'grants' AND m.enabled
       AND v.id = public_vote.vote_id AND v.status <> 'draft')
  SELECT CASE WHEN s.id IS NULL THEN 'not_found' ELSE 'ok' END,
         CASE WHEN s.id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
           'funder', s.funder, 'title', s.title, 'introduction', s.introduction,
           'eligibility', s.eligibility, 'kind', s.kind, 'maxChoices', s.max_choices,
           'budgetMinor', s.budget_minor, 'currency', s.currency,
           'opensAt', s.opens_at, 'closesAt', s.closes_at, 'timeZone', s.timezone,
           'signUp', s.sign_up, 'asksPostcode', pg_catalog.cardinality(s.postcode_areas) > 0,
           'state', CASE WHEN s.status IN ('cancelled', 'published') THEN s.status
                         WHEN s.opens_at > pg_catalog.now() THEN 'upcoming'
                         WHEN s.closes_at > pg_catalog.now() THEN 'open'
                         ELSE 'closed' END,
           'voter', CASE WHEN public_vote.key_hash IS NULL THEN NULL ELSE COALESCE(
             (SELECT CASE WHEN k.voter_id IS NULL THEN 'ready' ELSE 'voted' END
                FROM grants.vote_voter AS p
                LEFT JOIN grants.vote_mark AS k ON k.tenant_id = p.tenant_id AND k.voter_id = p.id
               WHERE p.tenant_id = s.tenant_id AND p.vote_id = s.id
                 AND p.key_hash = public_vote.key_hash), 'unknown') END,
           'options', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                'id', o.id, 'title', o.title, 'summary', o.summary,
                                'costMinor', o.cost_minor,
                                'goesForward', CASE WHEN s.status = 'published' THEN o.goes_forward END)
                                || CASE WHEN EXISTS (
                                     SELECT FROM grants.application AS a
                                      WHERE a.tenant_id = o.tenant_id AND a.id = o.application_id
                                        AND a.status = 'withdrawn')
                                   THEN '{"withdrawn": true}'::jsonb ELSE '{}'::jsonb END
                              ORDER BY o.position), '[]')
                         FROM grants.vote_option AS o
                        WHERE o.tenant_id = s.tenant_id AND o.vote_id = s.id),
           'results', CASE WHEN s.status = 'published' THEN
             (SELECT pg_catalog.jsonb_build_object('ballots', c.ballots, 'voters', c.voters,
                                                   'options', c.results)
                FROM grants.vote_count AS c
               WHERE c.tenant_id = s.tenant_id AND c.vote_id = s.id
               ORDER BY c.number DESC LIMIT 1) END,
           'outcomeNote', CASE WHEN s.status = 'published' THEN s.outcome_note END) END
    FROM (SELECT) AS one
    LEFT JOIN shown AS s ON true;
END;

RESET ROLE;
REVOKE CREATE ON SCHEMA grants FROM owner_grants_public_vote;
