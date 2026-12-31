-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0650, down: concerns and endings are written over again, and the
-- figures count as migration 0438 had them. The earlier words are lost; the
-- dates put right stay right.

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
                                     ORDER BY e.happened_on, e.step) AS until
      FROM cases.case_event e
     WHERE e.tenant_id = app.current_tenant_id() AND e.kind IN ('state', 'service')
  )
  SELECT s.id, span.month,
         (count(*) FILTER (WHERE x.kind = 'state' AND x.to_state = 'referred'
            AND x.happened_on >= span.month))::integer,
         (count(*) FILTER (WHERE x.kind = 'state' AND x.to_state = 'open'
            AND x.happened_on >= span.month))::integer,
         (count(*) FILTER (WHERE x.kind = 'state' AND x.to_state = 'closed'
            AND x.happened_on >= span.month))::integer,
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

DROP TRIGGER set_last_contact ON cases.contact;
CREATE OR REPLACE FUNCTION cases.set_last_contact()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  UPDATE cases."case" c SET last_contact_at = NEW.happened_at
   WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id
     AND (c.last_contact_at IS NULL OR c.last_contact_at < NEW.happened_at);
  RETURN NULL;
END
$function$;
CREATE TRIGGER set_last_contact AFTER INSERT ON cases.contact
  FOR EACH ROW WHEN (NEW.with_client) EXECUTE FUNCTION cases.set_last_contact();

DROP TRIGGER erase_earlier ON cases."case";
DROP FUNCTION cases.erase_earlier();
DROP TABLE cases.earlier_closing;
DROP TABLE cases.earlier_flag;
