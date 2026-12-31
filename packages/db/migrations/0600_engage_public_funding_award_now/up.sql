-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- The public funding page shows an award as it stands: at the amount its last
-- variation left (#1080), and gone once a withdrawn offer's day has come and
-- not before (#1134). The function is as 0574 made it but for those two.

GRANT SELECT (tenant_id, id, application_id, status, award_after_minor, settled_at)
   ON grants.variation TO owner_engage_public_funding;
CREATE POLICY public_funding_select ON grants.variation FOR SELECT
  TO owner_engage_public_funding USING (status = 'applied');

GRANT CREATE ON SCHEMA engage TO owner_engage_public_funding;
SET LOCAL ROLE owner_engage_public_funding;
CREATE OR REPLACE FUNCTION engage.public_funding(slug text, programme_id uuid, year integer, search text,
                                      skip integer, OUT code text, OUT page jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH funder AS (
    SELECT t.id AS tenant_id, t.name, t.timezone, t.fiscal_year_start_month AS starts,
           p.heading, p.introduction, p.show_stories, p.show_amounts, p.include_individuals,
           p.awards_from, COALESCE(p.published, false) AS published,
           COALESCE(p.show_awards, false) AND EXISTS (
             SELECT FROM app.tenant_module AS g
              WHERE g.tenant_id = t.id AND g.module = 'grants' AND g.enabled) AS show_awards
      FROM app.tenant AS t
      JOIN app.tenant_module AS m ON m.tenant_id = t.id AND m.module = 'engage' AND m.enabled
      LEFT JOIN engage.public_page AS p ON p.tenant_id = t.id
     WHERE t.slug = public_funding.slug AND t.status = 'active'),
  released AS (
    SELECT f.tenant_id, f.starts, f.show_amounts, f.awards_from, d.id, d.currency,
           -- The last variation applied gives the award, as the grants register reads it.
           COALESCE((SELECT v.award_after_minor FROM grants.variation AS v
                      WHERE v.tenant_id = a.tenant_id AND v.application_id = a.id
                        AND v.status = 'applied'
                      ORDER BY v.settled_at DESC, v.id DESC LIMIT 1),
                    d.amount_minor) AS amount_minor,
           a.organisation_id, a.applicant_kind, o.name AS recipient,
           p.id AS programme_id, p.title AS programme, r.title AS round,
           (d.released_at AT TIME ZONE f.timezone)::date AS awarded_on
      FROM funder AS f
      JOIN grants.decision AS d ON d.tenant_id = f.tenant_id
      JOIN grants.application AS a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
      JOIN grants.round AS r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
      JOIN grants.programme AS p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
      LEFT JOIN party.party AS q
        ON q.tenant_id = a.tenant_id AND q.id = a.organisation_id AND q.status <> 'erased'
      LEFT JOIN party.organisation AS o ON o.tenant_id = q.tenant_id AND o.id = q.id
     WHERE f.published AND f.show_awards
       AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
       AND CASE a.applicant_kind WHEN 'individual' THEN f.include_individuals
                                 ELSE o.id IS NOT NULL END
       AND NOT EXISTS (SELECT FROM engage.unlisted_award AS u
                        WHERE u.tenant_id = a.tenant_id AND u.application_id = a.id)
       AND 'offer_withdrawn' IS DISTINCT FROM (
             SELECT s.status FROM grants.grant_status AS s
              WHERE s.tenant_id = a.tenant_id AND s.application_id = a.id
                AND s.effective_on <= (pg_catalog.now() AT TIME ZONE f.timezone)::date
              ORDER BY s.effective_on DESC, s.created_at DESC, s.id DESC LIMIT 1)),
  award AS (
    SELECT r.*,
           EXTRACT(year FROM r.awarded_on
                   - pg_catalog.make_interval(months => r.starts - 1))::integer AS year
      FROM released AS r
     WHERE r.awards_from IS NULL OR r.awarded_on >= r.awards_from),
  found AS (
    SELECT a.* FROM award AS a
     WHERE (public_funding.programme_id IS NULL OR a.programme_id = public_funding.programme_id)
       AND (public_funding.year IS NULL OR a.year = public_funding.year)
       AND (public_funding.search IS NULL
            OR (a.applicant_kind <> 'individual'
                AND pg_catalog.strpos(
                  pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.normalize(
                    pg_catalog.translate(a.recipient, U&'\2018\2019\201B\02BC\0060\00B4\2032\2010\2011\2012\2013\2014\2212', '''''''''''''''------'),
                    'NFKD'), '[\u0300-\u036f]', '', 'g')),
                  pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.normalize(
                    pg_catalog.translate(public_funding.search, U&'\2018\2019\201B\02BC\0060\00B4\2032\2010\2011\2012\2013\2014\2212', '''''''''''''''------'),
                    'NFKD'), '[\u0300-\u036f]', '', 'g'))) > 0))),
  shown AS (
    SELECT * FROM found ORDER BY awarded_on DESC, id
     LIMIT 20 OFFSET GREATEST(COALESCE(public_funding.skip, 0), 0))
  SELECT CASE WHEN f.tenant_id IS NULL THEN 'not_found' WHEN f.published THEN 'ok' ELSE 'off' END,
         CASE WHEN f.published THEN pg_catalog.jsonb_build_object(
           'funder', f.name, 'heading', f.heading, 'introduction', f.introduction,
           'showsStories', f.show_stories, 'showsAwards', f.show_awards,
           'showsAmounts', f.show_amounts, 'yearStartMonth', f.starts,
           'found', (SELECT pg_catalog.count(*) FROM found),
           'recipients', (SELECT pg_catalog.count(DISTINCT organisation_id) FROM found),
           'amounts', CASE WHEN f.show_amounts THEN (
             SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'currency', s.currency, 'amountMinor', s.amount)
                               ORDER BY s.amount DESC, s.currency), '[]')
               FROM (SELECT currency, pg_catalog.sum(amount_minor)::bigint AS amount
                       FROM found WHERE currency IS NOT NULL GROUP BY currency) AS s)
             ELSE '[]' END,
           'programmes', (
             SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'id', s.programme_id, 'title', s.programme, 'awards', s.awards)
                               ORDER BY s.programme, s.programme_id), '[]')
               FROM (SELECT programme_id, programme, pg_catalog.count(*) AS awards
                       FROM award GROUP BY programme_id, programme) AS s),
           'years', (
             SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'year', s.year, 'awards', s.awards) ORDER BY s.year DESC), '[]')
               FROM (SELECT year, pg_catalog.count(*) AS awards FROM award GROUP BY year) AS s),
           'awards', (
             SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'recipient', CASE WHEN s.applicant_kind <> 'individual'
                                                 THEN s.recipient END,
                               'programme', s.programme, 'round', s.round,
                               'awardedOn', s.awarded_on,
                               'amountMinor', CASE WHEN f.show_amounts THEN s.amount_minor END,
                               'currency', CASE WHEN f.show_amounts THEN s.currency END)
                               ORDER BY s.awarded_on DESC, s.id), '[]')
               FROM shown AS s)) END
    FROM (SELECT) AS one
    LEFT JOIN funder AS f ON true;
END;
RESET ROLE;
REVOKE CREATE ON SCHEMA engage FROM owner_engage_public_funding;
