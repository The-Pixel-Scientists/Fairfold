-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0650, up: what a concern said before it was changed, and how a
-- case ended before it was opened again. Both were written over, and the
-- audit log says only that they changed, because the words are special
-- category (ADR 0027, ADR 0141). They are kept here, with the case: opened
-- by whoever may open it, cleared when it is erased and at no other time.
--
-- Three figures only ever moved the kind way, and now follow what is so:
-- the start of a case put back on the waiting list, the last contact once a
-- note is corrected, and a closing that did not last.

-- ------------------------------------------------------ concerns, as they were

-- One row for each change: what it said until then, who changed it and when.
CREATE TABLE cases.earlier_flag (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  flag_id uuid NOT NULL,
  kind text NOT NULL,
  level text NOT NULL,
  detail text NOT NULL,
  review_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, flag_id) REFERENCES cases.flag (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX earlier_flag_case ON cases.earlier_flag (tenant_id, case_id, created_at);
CREATE INDEX earlier_flag_flag ON cases.earlier_flag (tenant_id, flag_id);
SELECT app.enable_tenant_rls('cases.earlier_flag');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.earlier_flag
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
SELECT app.deny_command('cases.earlier_flag', 'DELETE');
SELECT app.deny_command('cases.earlier_flag', 'UPDATE');
SELECT app.enable_reach_rls('cases.earlier_flag', 'cases.reaches_case(uuid, boolean)', 'case_id');
ALTER POLICY reach_select ON cases.earlier_flag USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = earlier_flag.tenant_id AND c.id = earlier_flag.case_id));
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.earlier_flag
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();
CREATE TRIGGER refuse_erased_person BEFORE INSERT OR UPDATE OF kind, level, detail ON cases.earlier_flag
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();
GRANT SELECT, INSERT (tenant_id, case_id, flag_id, kind, level, detail, review_on, created_by)
   ON cases.earlier_flag TO app_api;

-- ------------------------------------------------- endings that did not last

-- One row for each time a closed case was opened again: how it had ended.
CREATE TABLE cases.earlier_closing (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  closed_on date NOT NULL,
  -- Null for one that was opened again before this migration.
  reason text,
  summary text NOT NULL,
  -- A list of {"outcomeId", "name", "result", "note"}, as cases.outcome held them.
  outcomes jsonb NOT NULL CHECK (jsonb_typeof(outcomes) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES cases."case" (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX earlier_closing_case ON cases.earlier_closing (tenant_id, case_id, created_at);
SELECT app.enable_tenant_rls('cases.earlier_closing');
CREATE TRIGGER set_created_at BEFORE INSERT ON cases.earlier_closing
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
SELECT app.deny_command('cases.earlier_closing', 'DELETE');
SELECT app.deny_command('cases.earlier_closing', 'UPDATE');
SELECT app.enable_reach_rls('cases.earlier_closing', 'cases.reaches_case(uuid, boolean)', 'case_id');
ALTER POLICY reach_select ON cases.earlier_closing USING (EXISTS (
  SELECT FROM cases."case" c WHERE c.tenant_id = earlier_closing.tenant_id AND c.id = earlier_closing.case_id));
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON cases.earlier_closing
  FOR EACH ROW EXECUTE FUNCTION cases.keep_erased();
GRANT SELECT, INSERT (tenant_id, case_id, closed_on, reason, summary, outcomes)
   ON cases.earlier_closing TO app_api;

-- ------------------------------------------------------------------- erasing

-- The earlier words go whenever the case's own do: cases.erase() sets
-- erased_at last, for a person, by hand, when its time is up and after a
-- restore. It runs before that change, while the case still takes one.
CREATE FUNCTION cases.erase_earlier()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  UPDATE cases.earlier_flag x SET detail = 'erased'
   WHERE x.tenant_id = NEW.tenant_id AND x.case_id = NEW.id;
  UPDATE cases.earlier_closing x SET summary = '', outcomes = '[]'
   WHERE x.tenant_id = NEW.tenant_id AND x.case_id = NEW.id;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION cases.erase_earlier() FROM PUBLIC;
GRANT SELECT (tenant_id, case_id), UPDATE (detail) ON cases.earlier_flag TO owner_cases_erase;
GRANT SELECT (tenant_id, case_id), UPDATE (summary, outcomes) ON cases.earlier_closing
   TO owner_cases_erase;
CREATE TRIGGER erase_earlier BEFORE UPDATE OF erased_at ON cases."case"
  FOR EACH ROW WHEN (OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL)
  EXECUTE FUNCTION cases.erase_earlier();

-- -------------------------------------------------------------- last contact

-- A correction stands in for the note it corrects, so the latest contact is
-- looked for again among the notes nobody has corrected.
CREATE OR REPLACE FUNCTION cases.set_last_contact()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.corrects_id IS NOT NULL THEN
    UPDATE cases."case" c SET last_contact_at = (
        SELECT max(n.happened_at) FROM cases.contact n
         WHERE n.tenant_id = NEW.tenant_id AND n.case_id = NEW.case_id AND n.with_client
           AND NOT EXISTS (SELECT FROM cases.contact x
                            WHERE x.tenant_id = n.tenant_id AND x.corrects_id = n.id))
     WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id;
    RETURN NULL;
  END IF;
  UPDATE cases."case" c SET last_contact_at = NEW.happened_at
   WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.case_id
     AND (c.last_contact_at IS NULL OR c.last_contact_at < NEW.happened_at);
  RETURN NULL;
END
$function$;
DROP TRIGGER set_last_contact ON cases.contact;
CREATE TRIGGER set_last_contact AFTER INSERT ON cases.contact
  FOR EACH ROW WHEN (NEW.with_client OR NEW.corrects_id IS NOT NULL)
  EXECUTE FUNCTION cases.set_last_contact();

-- --------------------------------------------------------------- the figures

-- As migration 0438, but a closing counts only while it stands, as the
-- reasons and outcomes in cases.breakdown() already did.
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

-- ------------------------------------------------- what is already recorded

-- The owner reads and writes past row-level security only for these
-- statements, so they reach every tenant's cases. An erased case is left as
-- it is.
ALTER TABLE cases."case" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE cases.case_event NO FORCE ROW LEVEL SECURITY;
ALTER TABLE cases.contact NO FORCE ROW LEVEL SECURITY;
ALTER TABLE cases.outcome NO FORCE ROW LEVEL SECURITY;
ALTER TABLE cases.earlier_closing NO FORCE ROW LEVEL SECURITY;

-- A case open again still holds its last ending, which the next would replace.
INSERT INTO cases.earlier_closing (tenant_id, case_id, closed_on, summary, outcomes)
SELECT c.tenant_id, c.id, e.closed_on, c.end_summary, o.outcomes
  FROM cases."case" c
  JOIN LATERAL (SELECT max(x.happened_on) AS closed_on FROM cases.case_event x
                 WHERE x.tenant_id = c.tenant_id AND x.case_id = c.id
                   AND x.kind = 'state' AND x.to_state = 'closed') e ON e.closed_on IS NOT NULL
 CROSS JOIN LATERAL (
   SELECT COALESCE(jsonb_agg(jsonb_build_object('outcomeId', x.outcome_id, 'name', x.name,
                                                'result', x.result, 'note', x.note)
                             ORDER BY x.created_at, x.id), '[]') AS outcomes
     FROM cases.outcome x WHERE x.tenant_id = c.tenant_id AND x.case_id = c.id) o
 WHERE c.closed_on IS NULL AND c.erased_at IS NULL
   AND (c.end_summary <> '' OR o.outcomes <> '[]');
-- Added only now: a person erased today, whose cases are erased next, must not stop the copy above.
CREATE TRIGGER refuse_erased_person BEFORE INSERT OR UPDATE OF summary, outcomes
  ON cases.earlier_closing
  FOR EACH ROW EXECUTE FUNCTION cases.refuse_erased_person();

-- Started, put back on the waiting list, and perhaps started again: the last start counts.
UPDATE cases."case" c SET opened_on = s.started_on
  FROM (SELECT e.tenant_id, e.case_id,
               max(e.happened_on) FILTER (WHERE e.to_state = 'open'
                 AND e.from_state IN ('referred', 'waiting')) AS started_on
          FROM cases.case_event e WHERE e.kind = 'state'
         GROUP BY e.tenant_id, e.case_id
        HAVING bool_or(e.from_state = 'open' AND e.to_state = 'waiting')) s
 WHERE s.tenant_id = c.tenant_id AND s.case_id = c.id AND c.erased_at IS NULL
   AND c.state <> 'waiting' AND s.started_on IS NOT NULL AND c.opened_on <> s.started_on;
UPDATE cases."case" c SET opened_on = NULL
 WHERE c.state = 'waiting' AND c.opened_on IS NOT NULL AND c.erased_at IS NULL;

UPDATE cases."case" c SET last_contact_at = n.happened_at
  FROM (SELECT x.tenant_id, x.case_id, max(x.happened_at) FILTER (WHERE x.with_client
                 AND NOT EXISTS (SELECT FROM cases.contact y
                                  WHERE y.tenant_id = x.tenant_id AND y.corrects_id = x.id))
               AS happened_at
          FROM cases.contact x GROUP BY x.tenant_id, x.case_id
        HAVING bool_or(x.corrects_id IS NOT NULL)) n
 WHERE n.tenant_id = c.tenant_id AND n.case_id = c.id AND c.erased_at IS NULL
   AND c.last_contact_at IS DISTINCT FROM n.happened_at;

ALTER TABLE cases.earlier_closing FORCE ROW LEVEL SECURITY;
ALTER TABLE cases.outcome FORCE ROW LEVEL SECURITY;
ALTER TABLE cases.contact FORCE ROW LEVEL SECURITY;
ALTER TABLE cases.case_event FORCE ROW LEVEL SECURITY;
ALTER TABLE cases."case" FORCE ROW LEVEL SECURITY;
