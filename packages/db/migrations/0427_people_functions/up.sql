-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0427, up: Recruitment's two approved definer functions (ADR
-- 0023, ADR 0077), each with an owner role that owns nothing else.
--
-- people.public_vacancies(slug) is behind reading a tenant's open jobs
-- before sign-in (ADR 0035, ADR 0019), as volunteers.public_roles() is: it
-- resolves the tenant from the slug inside itself and returns the public
-- fields of modules/people/src/contracts/public.ts and nothing else. The
-- public route's rate limit guards it, and it writes no audit event.
--
-- people.clear_candidate(candidate_id) is the only way what is held about a
-- candidate is deleted, and app_worker alone may call it. It refuses unless
-- their person is erased in the tenant, or their application ended longer
-- ago than the organisation keeps one like it, so no caller can clear a
-- record early whatever it asks for.

-- A job is shown while it is open and its closing time has not passed. Rows
-- only for an active tenant with the tool on by an explicit row (ADR 0024),
-- soonest to close first, at most 200. Every not-found case returns no rows.
CREATE FUNCTION people.public_vacancies(slug text)
  RETURNS TABLE (
    vacancy_id uuid,
    title text,
    reference text,
    summary text,
    description text,
    place text,
    hours text,
    contract text,
    salary_from_minor bigint,
    salary_to_minor bigint,
    currency text,
    salary_per text,
    salary_note text,
    posts integer,
    closes_at timestamptz,
    opened_at timestamptz,
    essential text[],
    desirable text[],
    documents text[],
    intro text,
    time_zone text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT v.id, v.title, v.reference, v.summary, v.description, v.place, v.hours,
         COALESCE(c.name, ''), v.salary_from_minor, v.salary_to_minor, v.currency, v.salary_per,
         v.salary_note, v.posts, v.closes_at, v.opened_at,
         ARRAY(SELECT k.name FROM people.criterion AS k
                WHERE k.tenant_id = v.tenant_id AND k.vacancy_id = v.id AND k.essential
                ORDER BY k.position, k.id),
         ARRAY(SELECT k.name FROM people.criterion AS k
                WHERE k.tenant_id = v.tenant_id AND k.vacancy_id = v.id AND NOT k.essential
                ORDER BY k.position, k.id),
         ARRAY(SELECT i.name FROM people.wanted_document AS w
                 JOIN people.list_item AS i ON i.tenant_id = w.tenant_id AND i.id = w.item_id
                WHERE w.tenant_id = v.tenant_id AND w.vacancy_id = v.id
                ORDER BY i.position, i.id),
         COALESCE(s.intro, ''), t.timezone
    FROM app.tenant AS t
    JOIN app.tenant_module AS m ON m.tenant_id = t.id
    JOIN people.vacancy AS v ON v.tenant_id = t.id
    LEFT JOIN people.list_item AS c ON c.tenant_id = v.tenant_id AND c.id = v.contract_id
    LEFT JOIN people.setting AS s ON s.tenant_id = t.id
   WHERE t.slug = public_vacancies.slug AND t.status = 'active'
     AND m.module = 'people' AND m.enabled
     AND v.status = 'open'
     AND (v.closes_at IS NULL OR v.closes_at > pg_catalog.now())
   ORDER BY v.closes_at NULLS LAST, v.title, v.id
   LIMIT 200;
END;

GRANT USAGE ON SCHEMA app, people TO owner_people_public_vacancies;
GRANT SELECT (id, slug, status, timezone) ON app.tenant TO owner_people_public_vacancies;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module TO owner_people_public_vacancies;
GRANT SELECT (tenant_id, id, title, reference, summary, description, place, hours, contract_id,
              salary_from_minor, salary_to_minor, currency, salary_per, salary_note, posts,
              closes_at, status, opened_at)
   ON people.vacancy TO owner_people_public_vacancies;
GRANT SELECT (tenant_id, id, vacancy_id, name, essential, position)
   ON people.criterion TO owner_people_public_vacancies;
GRANT SELECT (tenant_id, vacancy_id, item_id)
   ON people.wanted_document TO owner_people_public_vacancies;
GRANT SELECT (tenant_id, id, name, position) ON people.list_item TO owner_people_public_vacancies;
GRANT SELECT (tenant_id, intro) ON people.setting TO owner_people_public_vacancies;
CREATE POLICY public_vacancies_select ON app.tenant FOR SELECT
  TO owner_people_public_vacancies USING (true);
CREATE POLICY public_vacancies_select ON app.tenant_module FOR SELECT
  TO owner_people_public_vacancies USING (true);
CREATE POLICY public_vacancies_select ON people.vacancy FOR SELECT
  TO owner_people_public_vacancies USING (true);
CREATE POLICY public_vacancies_select ON people.criterion FOR SELECT
  TO owner_people_public_vacancies USING (true);
CREATE POLICY public_vacancies_select ON people.wanted_document FOR SELECT
  TO owner_people_public_vacancies USING (true);
CREATE POLICY public_vacancies_select ON people.list_item FOR SELECT
  TO owner_people_public_vacancies USING (true);
CREATE POLICY public_vacancies_select ON people.setting FOR SELECT
  TO owner_people_public_vacancies USING (true);

REVOKE ALL ON FUNCTION people.public_vacancies(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION people.public_vacancies(text) TO app_api;
GRANT CREATE ON SCHEMA people TO owner_people_public_vacancies;
ALTER FUNCTION people.public_vacancies(text) OWNER TO owner_people_public_vacancies;
REVOKE CREATE ON SCHEMA people FROM owner_people_public_vacancies;

-- True once the candidate is cleared, and false if they already were. What
-- goes: their link to a person, what they sent, their files, every word
-- written about them, and their equality answers. What stays is their
-- number, stages, scores and dates, which point at nobody. It writes no
-- audit event: the erasure's own event, or the job's, covers it.
CREATE FUNCTION people.clear_candidate(candidate_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  clear_tenant CONSTANT uuid := app.current_tenant_id();
  held people.candidate;
  months integer;
BEGIN
  IF clear_tenant IS NULL THEN
    RAISE EXCEPTION 'Clearing a candidate needs a tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  SELECT c.* INTO held FROM people.candidate AS c
   WHERE c.tenant_id = clear_tenant AND c.id = clear_candidate.candidate_id
     FOR UPDATE;
  IF NOT FOUND OR held.cleared_at IS NOT NULL THEN
    RETURN false;
  END IF;
  SELECT CASE WHEN g.kind = 'hired' THEN COALESCE(s.keep_hired_months, 12)
              ELSE COALESCE(s.keep_months, 6) END
    INTO months
    FROM people.stage AS g
    LEFT JOIN people.setting AS s ON s.tenant_id = g.tenant_id
   WHERE g.tenant_id = clear_tenant AND g.id = held.stage_id;
  IF NOT party.is_erased(clear_tenant, held.person_id)
     AND (held.ended_at IS NULL
          OR held.ended_at > pg_catalog.now() - pg_catalog.make_interval(months => months)) THEN
    RAISE EXCEPTION 'A candidate is cleared once their time is up, or once they are erased.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  DELETE FROM people.monitoring_response AS r
   WHERE r.tenant_id = clear_tenant AND r.candidate_id = held.id;
  DELETE FROM people.document AS d
   WHERE d.tenant_id = clear_tenant AND d.candidate_id = held.id;
  DELETE FROM people.offer_check AS k
   WHERE k.tenant_id = clear_tenant AND k.candidate_id = held.id;
  -- What was still to happen does not: the time is free for someone else, and
  -- an offer nobody answered is withdrawn.
  UPDATE people.slot AS t SET candidate_id = NULL, booked_at = NULL
   WHERE t.tenant_id = clear_tenant AND t.candidate_id = held.id
     AND t.starts_at > pg_catalog.now();
  UPDATE people.offer AS o
     SET terms = '', answer_note = '',
         status = CASE WHEN o.status = 'made' THEN 'withdrawn' ELSE o.status END
   WHERE o.tenant_id = clear_tenant AND o.candidate_id = held.id;
  UPDATE people.score AS p SET note = ''
    FROM people.sheet AS h
   WHERE h.tenant_id = clear_tenant AND h.candidate_id = held.id
     AND p.tenant_id = h.tenant_id AND p.sheet_id = h.id AND p.note <> '';
  UPDATE people.sheet AS h SET comment = ''
   WHERE h.tenant_id = clear_tenant AND h.candidate_id = held.id AND h.comment <> '';
  UPDATE people.stage_move AS m SET note = ''
   WHERE m.tenant_id = clear_tenant AND m.candidate_id = held.id AND m.note <> '';
  UPDATE forms.response AS a SET answers = '{}'
   WHERE a.tenant_id = clear_tenant AND a.id = held.response_id AND a.answers <> '{}';
  UPDATE people.candidate AS c
     SET person_id = NULL, response_id = NULL, message = '', note = '',
         ended_at = COALESCE(c.ended_at, pg_catalog.now()), cleared_at = pg_catalog.now()
   WHERE c.tenant_id = clear_tenant AND c.id = held.id;
  RETURN true;
END
$function$;

GRANT USAGE ON SCHEMA app, party, forms, people TO owner_people_clear_candidate;
GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.release_file(uuid),
                          forms.answers_are_clean(jsonb)
   TO owner_people_clear_candidate;
-- party.is_erased()'s owner grants its right (ADR 0023).
SET LOCAL ROLE owner_party_is_erased;
GRANT EXECUTE ON FUNCTION party.is_erased(uuid, uuid) TO owner_people_clear_candidate;
RESET ROLE;
GRANT SELECT, UPDATE (person_id, response_id, message, note, ended_at, cleared_at)
   ON people.candidate TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, keep_months, keep_hired_months)
   ON people.setting TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, id, kind) ON people.stage TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, candidate_id), DELETE
   ON people.monitoring_response TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, candidate_id), DELETE ON people.document TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, candidate_id), DELETE
   ON people.offer_check TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, candidate_id, starts_at), UPDATE (candidate_id, booked_at)
   ON people.slot TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, candidate_id, status), UPDATE (terms, answer_note, status)
   ON people.offer TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, id, candidate_id, submitted_at, comment), UPDATE (comment)
   ON people.sheet TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, sheet_id, note), UPDATE (note)
   ON people.score TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, candidate_id, note), UPDATE (note)
   ON people.stage_move TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, id, answers), UPDATE (answers)
   ON forms.response TO owner_people_clear_candidate;
GRANT SELECT (tenant_id, id, released_at), UPDATE (released_at)
   ON app.file TO owner_people_clear_candidate;

REVOKE ALL ON FUNCTION people.clear_candidate(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION people.clear_candidate(uuid) TO app_worker;
GRANT CREATE ON SCHEMA people TO owner_people_clear_candidate;
ALTER FUNCTION people.clear_candidate(uuid) OWNER TO owner_people_clear_candidate;
REVOKE CREATE ON SCHEMA people FROM owner_people_clear_candidate;
