-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0751, up: a case counted as started each time it was opened again
-- (#1224). It now counts once, in the month of the start that stands, which is
-- the one its wait runs to. Otherwise as migration 0650 left it.

GRANT SELECT (from_state) ON cases.case_event TO owner_cases_counts;

GRANT CREATE ON SCHEMA cases TO owner_cases_counts;
SET LOCAL ROLE owner_cases_counts;
CREATE OR REPLACE FUNCTION cases.counts(months integer)
  RETURNS TABLE (service_id uuid, month date, referred integer, opened integer, closed integer,
                 declined integer, waiting integer, open integer, waited integer,
                 wait_days numeric)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH span AS (
    SELECT m::date AS month, (m + interval '1 month')::date AS next
      FROM pg_catalog.generate_series(
             pg_catalog.date_trunc('month', pg_catalog.now())
               - pg_catalog.make_interval(months => LEAST(GREATEST(counts.months, 1), 60) - 1),
             pg_catalog.date_trunc('month', pg_catalog.now()), interval '1 month') AS m
  ), step AS (
    SELECT e.service_id, e.case_id, e.kind, e.to_state, e.happened_on,
           lead(e.happened_on) OVER (PARTITION BY e.case_id
                                     ORDER BY e.happened_on, e.step) AS until,
           e.kind = 'state' AND e.to_state = 'open' AND e.from_state IS DISTINCT FROM 'closed'
             AND count(*) FILTER (WHERE e.kind = 'state' AND e.to_state = 'waiting')
                   OVER (PARTITION BY e.case_id ORDER BY e.happened_on DESC, e.step DESC) = 0
             AS started
      FROM cases.case_event e
     WHERE e.tenant_id = app.current_tenant_id() AND e.kind IN ('state', 'service')
  )
  SELECT s.id, span.month,
         (count(*) FILTER (WHERE x.kind = 'state' AND x.to_state = 'referred'
            AND x.happened_on >= span.month))::integer,
         (count(*) FILTER (WHERE x.started AND x.happened_on >= span.month))::integer,
         (count(*) FILTER (WHERE x.kind = 'state' AND x.to_state = 'closed'
            AND x.until IS NULL AND x.happened_on >= span.month))::integer,
         (count(*) FILTER (WHERE x.kind = 'state' AND x.to_state = 'declined'
            AND x.happened_on >= span.month))::integer,
         (count(*) FILTER (WHERE x.to_state IN ('referred', 'waiting')
            AND (x.until IS NULL OR x.until >= span.next)))::integer,
         (count(*) FILTER (WHERE x.to_state = 'open'
            AND (x.until IS NULL OR x.until >= span.next)))::integer,
         (SELECT count(*)::integer FROM cases."case" c
           WHERE c.tenant_id = s.tenant_id AND c.service_id = s.id
             AND c.opened_on >= span.month AND c.opened_on < span.next),
         (SELECT (percentile_cont(0.5) WITHIN GROUP (
                    ORDER BY (c.opened_on - c.referred_on)::double precision))::numeric(8, 1)
            FROM cases."case" c
           WHERE c.tenant_id = s.tenant_id AND c.service_id = s.id
             AND c.opened_on >= span.month AND c.opened_on < span.next)
    FROM cases.service s
   CROSS JOIN span
    LEFT JOIN step x ON x.service_id = s.id AND x.happened_on < span.next
   WHERE s.tenant_id = app.current_tenant_id()
   GROUP BY s.tenant_id, s.id, span.month, span.next
   ORDER BY span.month, s.id;
END;
RESET ROLE;
REVOKE CREATE ON SCHEMA cases FROM owner_cases_counts;
