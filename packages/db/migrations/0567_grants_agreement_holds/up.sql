-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0567: an accepted agreement keeps which payment each condition
-- held back and which report met it, by their ids (ADR 0121, #902, #903). A
-- variation may drop a payment and renumber the rest, which is no change to
-- the conditions. A signature also covers the day that report is due, since two
-- reports may share a title and the day decides when money moves.
--
-- Both functions are written out whole, so a database that ran an earlier
-- 0540 is put right too. Only an agreement half signed when this runs, with
-- a condition that a report meets, has to be signed again.

CREATE OR REPLACE FUNCTION grants.agreement_says(agreement uuid)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT jsonb_build_object(
    'terms', g.terms,
    'award', coalesce(
      (SELECT v.award_after_minor FROM grants.variation v
        WHERE v.tenant_id = g.tenant_id AND v.application_id = g.application_id
          AND v.status = 'applied'
        ORDER BY v.settled_at DESC, v.id DESC LIMIT 1),
      (SELECT d.amount_minor FROM grants.decision d
        WHERE d.tenant_id = g.tenant_id AND d.application_id = g.application_id)),
    'currency', (SELECT d.currency FROM grants.decision d
                  WHERE d.tenant_id = g.tenant_id AND d.application_id = g.application_id),
    'dates', coalesce(
      (SELECT jsonb_build_array(f.starts_on, f.ends_on) FROM grants.fellowship f
        WHERE f.tenant_id = g.tenant_id AND f.application_id = g.application_id),
      (SELECT jsonb_build_array(t.starts_on, t.ends_on) FROM grants.grant_dates t
        WHERE t.tenant_id = g.tenant_id AND t.application_id = g.application_id),
      jsonb_build_array(NULL, NULL)),
    'payments', (SELECT jsonb_agg(jsonb_build_object(
                          'dueOn', p.due_on, 'amountMinor', p.amount_minor,
                          'basis', p.basis, 'condition', p.condition) ORDER BY p.position)
                   FROM grants.payment p
                  WHERE p.tenant_id = g.tenant_id AND p.application_id = g.application_id),
    'conditions', (SELECT jsonb_agg(jsonb_build_object(
                            'title', c.title,
                            'payment', CASE WHEN h.id IS NOT NULL THEN jsonb_build_object(
                              'number', h.position, 'dueOn', h.due_on,
                              'amountMinor', h.amount_minor) END,
                            'report', r.title)
                            || CASE WHEN r.id IS NULL THEN '{}'
                                 ELSE jsonb_build_object('reportDueOn', r.due_on) END
                          ORDER BY c.title COLLATE "C", h.position, r.title COLLATE "C", r.due_on)
                     FROM grants.award_condition c
                     LEFT JOIN grants.payment h
                       ON h.tenant_id = c.tenant_id AND h.id = c.payment_id
                     LEFT JOIN grants.progress_report r
                       ON r.tenant_id = c.tenant_id AND r.id = c.report_id
                    WHERE c.tenant_id = g.tenant_id AND c.application_id = g.application_id)
  )
    FROM grants.agreement g
   WHERE g.tenant_id = app.current_tenant_id() AND g.id = agreement
$function$;

-- The payment and report behind each condition, beside what was agreed and not
-- part of it: the hash would otherwise change with a record nobody sees.
CREATE FUNCTION grants.agreement_holds(agreement uuid)
  RETURNS jsonb
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'title', c.title, 'paymentId', c.payment_id, 'reportId', c.report_id)
         ORDER BY c.position, c.id), '[]')
    FROM grants.agreement g
    JOIN grants.award_condition c
      ON c.tenant_id = g.tenant_id AND c.application_id = g.application_id
   WHERE g.tenant_id = app.current_tenant_id() AND g.id = agreement
$function$;
REVOKE ALL ON FUNCTION grants.agreement_holds(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grants.agreement_holds(uuid) TO app_api;

-- As migration 0540, and: what each condition held is kept on acceptance.
CREATE OR REPLACE FUNCTION grants.check_agreement_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.application_id, NEW.created_at, NEW.created_by)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.application_id, OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'An agreement keeps its application and who wrote it.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_fixed';
  END IF;
  IF OLD.state = 'accepted' THEN
    RAISE EXCEPTION 'An accepted agreement does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_accepted_fixed';
  END IF;
  IF OLD.state = 'offered' AND NEW.terms IS DISTINCT FROM OLD.terms THEN
    RAISE EXCEPTION 'An offered agreement keeps its terms. Take the offer back first.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_offered_fixed';
  END IF;
  IF OLD.state <> 'draft' AND NEW.signatures_needed IS DISTINCT FROM OLD.signatures_needed THEN
    RAISE EXCEPTION 'An offered agreement keeps how many people sign it. Take the offer back first.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_offered_fixed';
  END IF;
  NEW.offer := OLD.offer;
  NEW.agreed := OLD.agreed;
  IF NEW.state = 'accepted' THEN
    IF OLD.state <> 'offered' THEN
      RAISE EXCEPTION 'Only an offered agreement is accepted.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_offered_first';
    END IF;
    IF OLD.signatures_needed > 1 AND (
         SELECT count(DISTINCT s.person_id) FROM grants.agreement_signature s
          WHERE s.tenant_id = OLD.tenant_id AND s.agreement_id = OLD.id AND s.offer = OLD.offer
            AND s.agreed_sha256 = grants.agreement_digest(OLD.id)) < OLD.signatures_needed THEN
      RAISE EXCEPTION 'The agreement does not have the signatures it needs.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'agreement_signatures_needed';
    END IF;
    NEW.accepted_at := pg_catalog.now();
    NEW.agreed := grants.agreement_says(OLD.id)
      || pg_catalog.jsonb_build_object('held', grants.agreement_holds(OLD.id));
  END IF;
  IF NEW.state = 'offered' AND OLD.state = 'draft' THEN
    NEW.offered_at := pg_catalog.now();
    NEW.offer := OLD.offer + 1;
  END IF;
  RETURN NEW;
END
$function$;
