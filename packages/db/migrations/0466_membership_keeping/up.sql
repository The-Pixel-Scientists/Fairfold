-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0466, up: how long what a former member wrote is kept
-- (ADR 0078). Until now it was kept until they were erased.
--
-- An organisation may say how many years. With none given nothing goes. The
-- years run from the day a membership lapsed or somebody left, or from the
-- day of the last decision on them if that is later, as it is for somebody
-- turned away.
--
-- membership.clear_due_writing() then takes away what they wrote and what was
-- written about them: the working note, what they said when they applied,
-- their plans and goals, what they logged and its files, their answers to a
-- review, their directory entry, and who looked after an organisation's
-- membership. The register stays, as a professional body answers for it many
-- years later: who was a member, their number and grade, the days, and what
-- was asked for and paid. It leaves anyone under a legal hold, an organisation
-- whose membership somebody under one looks after, and anyone who still owes
-- something or has an application open. The nightly sweep reaches it through
-- app.apply_retention('member_writing'), whose owner alone may call it. The
-- answers sent with a form are Forms' own, and go when that form's keeping
-- time is up.

ALTER TABLE membership.setting
  ADD COLUMN keep_years integer CONSTRAINT setting_keep_years CHECK (keep_years BETWEEN 1 AND 50);
GRANT INSERT (keep_years), UPDATE (keep_years) ON membership.setting TO app_api;

-- When what they wrote was last cleared. Somebody who comes back and leaves
-- again is cleared again, years after that.
ALTER TABLE membership.member ADD COLUMN cleared_at timestamptz;

-- The day the years run from, or null for someone who has not stopped. Being
-- turned away on coming back leaves them as they were, so the last decision
-- counts for them too.
CREATE FUNCTION membership.stopped_on(tenant_id uuid, member_id uuid)
  RETURNS date
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT CASE WHEN m.status IN ('lapsed', 'left', 'refused') THEN
           GREATEST(m.ended_on,
                    (SELECT max(a.decided_at)::date FROM membership.application AS a
                      WHERE a.tenant_id = m.tenant_id AND a.member_id = m.id))
         END
    FROM membership.member AS m
   WHERE m.tenant_id = stopped_on.tenant_id AND m.id = stopped_on.member_id;
END;
REVOKE ALL ON FUNCTION membership.stopped_on(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION membership.stopped_on(uuid, uuid) TO app_api, owner_app_apply_retention;

-- Whether somebody's time is up, whatever else may hold them back.
CREATE FUNCTION membership.is_due(tenant_id uuid, member_id uuid)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT COALESCE(
    membership.stopped_on(is_due.tenant_id, is_due.member_id)
      < (now() - make_interval(years => (SELECT s.keep_years FROM membership.setting AS s
                                          WHERE s.tenant_id = is_due.tenant_id)))::date,
    false);
END;
REVOKE ALL ON FUNCTION membership.is_due(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION membership.is_due(uuid, uuid) TO owner_app_apply_retention;

-- What the function below needs and no more, and a policy on each table that
-- holds even its owner to people whose time is up.
GRANT USAGE ON SCHEMA membership TO owner_app_apply_retention;
GRANT SELECT (tenant_id, keep_years) ON membership.setting TO owner_app_apply_retention;
GRANT SELECT (tenant_id, member_id, status) ON membership.charge TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, person_id, organisation_id, status, ended_on, note, cleared_at),
      UPDATE (note, cleared_at)
   ON membership.member TO owner_app_apply_retention;
GRANT SELECT (tenant_id, member_id, status, decided_at, message, response_id, decision_words),
      UPDATE (message, response_id, decision_words)
   ON membership.application TO owner_app_apply_retention;
GRANT SELECT (tenant_id, member_id, person_id),
      DELETE
   ON membership.contact TO owner_app_apply_retention;
GRANT SELECT (tenant_id, member_id, aims, looking_back),
      UPDATE (aims, looking_back)
   ON membership.plan TO owner_app_apply_retention;
GRANT SELECT (tenant_id, member_id, words, how, came_of_it),
      UPDATE (words, how, came_of_it)
   ON membership.goal TO owner_app_apply_retention;
GRANT SELECT (tenant_id, member_id, title, learned),
      UPDATE (title, learned)
   ON membership.activity TO owner_app_apply_retention;
GRANT SELECT (tenant_id, member_id, file_id),
      DELETE
   ON membership.evidence TO owner_app_apply_retention;
GRANT SELECT (tenant_id, member_id, answer, note),
      UPDATE (answer, note)
   ON membership.review_member TO owner_app_apply_retention;
GRANT SELECT (tenant_id, member_id),
      DELETE
   ON membership.directory_entry TO owner_app_apply_retention;

CREATE POLICY retention_clear ON membership.member AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (membership.is_due(tenant_id, id));
CREATE POLICY retention_clear ON membership.application AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (membership.is_due(tenant_id, member_id));
CREATE POLICY retention_clear ON membership.contact AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (membership.is_due(tenant_id, member_id));
CREATE POLICY retention_clear ON membership.plan AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (membership.is_due(tenant_id, member_id));
CREATE POLICY retention_clear ON membership.goal AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (membership.is_due(tenant_id, member_id));
CREATE POLICY retention_clear ON membership.activity AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (membership.is_due(tenant_id, member_id));
CREATE POLICY retention_clear ON membership.evidence AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (membership.is_due(tenant_id, member_id));
CREATE POLICY retention_clear ON membership.review_member AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (membership.is_due(tenant_id, member_id));
CREATE POLICY retention_clear ON membership.directory_entry AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (membership.is_due(tenant_id, member_id));

-- Clears at most so many members and says what it changed in each table. A
-- member who comes back meanwhile waits for the row and is read again.
CREATE FUNCTION membership.clear_due_writing(at_most integer)
  RETURNS TABLE (target text, deleted integer, anonymised integer)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  clear_tenant CONSTANT uuid := app.current_tenant_id();
  years integer;
  due uuid[];
BEGIN
  SELECT s.keep_years INTO years FROM membership.setting AS s WHERE s.tenant_id = clear_tenant;
  IF years IS NOT NULL THEN
    due := ARRAY(
      SELECT m.id FROM membership.member AS m
       WHERE m.tenant_id = clear_tenant AND m.status IN ('lapsed', 'left', 'refused')
         AND membership.is_due(m.tenant_id, m.id)
         AND (m.cleared_at IS NULL
              OR m.cleared_at::date <= membership.stopped_on(m.tenant_id, m.id))
         AND NOT EXISTS (SELECT FROM party.party AS p
                          WHERE p.tenant_id = m.tenant_id
                            AND p.id = COALESCE(m.person_id, m.organisation_id)
                            AND p.status = 'erased')
         AND NOT EXISTS (SELECT FROM privacy.legal_hold AS h
                          WHERE h.tenant_id = m.tenant_id AND h.lifted_at IS NULL
                            AND (h.person_id = m.person_id
                                 OR h.person_id IN (SELECT x.person_id FROM membership.contact AS x
                                                     WHERE x.tenant_id = m.tenant_id
                                                       AND x.member_id = m.id)))
         AND NOT EXISTS (SELECT FROM membership.charge AS c
                          WHERE c.tenant_id = m.tenant_id AND c.member_id = m.id
                            AND c.status = 'open')
         AND NOT EXISTS (SELECT FROM membership.application AS a
                          WHERE a.tenant_id = m.tenant_id AND a.member_id = m.id
                            AND a.status IN ('waiting', 'asked'))
       ORDER BY m.id
       LIMIT clear_due_writing.at_most
         FOR UPDATE OF m);
  END IF;

  target := 'membership.member';
  UPDATE membership.member AS m SET note = '', cleared_at = pg_catalog.now()
   WHERE m.tenant_id = clear_tenant AND m.id = ANY (due);
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'membership.application';
  UPDATE membership.application AS x SET message = '', response_id = NULL, decision_words = ''
   WHERE x.tenant_id = clear_tenant AND x.member_id = ANY (due)
     AND (x.message <> '' OR x.response_id IS NOT NULL OR x.decision_words <> '');
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'membership.contact';
  DELETE FROM membership.contact AS x
   WHERE x.tenant_id = clear_tenant AND x.member_id = ANY (due);
  GET DIAGNOSTICS deleted = ROW_COUNT;
  anonymised := 0;
  RETURN NEXT;

  target := 'membership.plan';
  UPDATE membership.plan AS x SET aims = '', looking_back = ''
   WHERE x.tenant_id = clear_tenant AND x.member_id = ANY (due)
     AND (x.aims <> '' OR x.looking_back <> '');
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'membership.goal';
  UPDATE membership.goal AS x SET words = '', how = '', came_of_it = ''
   WHERE x.tenant_id = clear_tenant AND x.member_id = ANY (due)
     AND (x.words <> '' OR x.how <> '' OR x.came_of_it <> '');
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'membership.activity';
  UPDATE membership.activity AS x SET title = '', learned = ''
   WHERE x.tenant_id = clear_tenant AND x.member_id = ANY (due)
     AND (x.title <> '' OR x.learned <> '');
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'membership.evidence';
  -- The trigger releases each file, and the file sweep deletes it.
  DELETE FROM membership.evidence AS x
   WHERE x.tenant_id = clear_tenant AND x.member_id = ANY (due);
  GET DIAGNOSTICS deleted = ROW_COUNT;
  anonymised := 0;
  RETURN NEXT;

  target := 'membership.review_member';
  UPDATE membership.review_member AS x SET answer = '', note = ''
   WHERE x.tenant_id = clear_tenant AND x.member_id = ANY (due)
     AND (x.answer <> '' OR x.note <> '');
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'membership.directory_entry';
  DELETE FROM membership.directory_entry AS x
   WHERE x.tenant_id = clear_tenant AND x.member_id = ANY (due);
  GET DIAGNOSTICS deleted = ROW_COUNT;
  anonymised := 0;
  RETURN NEXT;
END
$function$;
REVOKE ALL ON FUNCTION membership.clear_due_writing(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION membership.clear_due_writing(integer) TO owner_app_apply_retention;

-- Replaced as its owner, so it keeps its owner and grants (ADR 0023). The
-- earlier targets are as migration 0465 wrote them.
GRANT CREATE ON SCHEMA app TO owner_app_apply_retention;
SET LOCAL ROLE owner_app_apply_retention;

CREATE OR REPLACE FUNCTION app.apply_retention(policy text)
  RETURNS TABLE (target text, deleted integer, anonymised integer)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  retention_tenant CONSTANT uuid := app.current_tenant_id();
  batch_size CONSTANT integer := 1000;
  minimum_days integer;
  setting_days integer;
  cut_off timestamptz;
  removed integer;
  emptied integer := 0;
  due uuid[];
BEGIN
  IF retention_tenant IS NULL THEN
    RAISE EXCEPTION 'Retention applies only with a tenant set.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF policy = 'audit' THEN
    RAISE EXCEPTION 'The audit policy is applied by app.purge_expired_audit().'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Volunteers and Membership each work out who is due and clear them, as this
  -- function's owner. The condition keeps the other from running at all.
  IF policy IN ('volunteer_records', 'member_writing') THEN
    FOR target, deleted, anonymised IN
      SELECT c.target, c.deleted, c.anonymised FROM volunteers.clear_due_records(200) AS c
       WHERE policy = 'volunteer_records'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM membership.clear_due_writing(200) AS c
       WHERE policy = 'member_writing'
    LOOP
      IF deleted + anonymised > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target)
                  || CASE WHEN anonymised > 0
                          THEN pg_catalog.jsonb_build_object('anonymised', anonymised)
                          ELSE pg_catalog.jsonb_build_object('deleted', deleted) END);
      END IF;
      RETURN NEXT;
    END LOOP;
    RETURN;
  END IF;

  IF policy = 'forms_responses' THEN
    cut_off := pg_catalog.now() - interval '1 day';
    target := 'forms.respondent_token';
    DELETE FROM forms.respondent_token
     WHERE id = ANY (ARRAY(SELECT t.id FROM forms.respondent_token t
                            WHERE t.tenant_id = retention_tenant AND t.expires_at < cut_off
                            LIMIT batch_size));
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed > 0 THEN
      INSERT INTO app.audit_event
        (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
      VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
              'platform.retention.applied', 'platform.retention', retention_tenant,
              pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
    END IF;
    deleted := removed;
    anonymised := 0;
    RETURN NEXT;

    target := 'forms.response_note';
    DELETE FROM forms.response_note
     WHERE id = ANY (ARRAY(SELECT n.id FROM forms.response_note n
                            WHERE n.tenant_id = retention_tenant AND n.retain_until < cut_off
                              AND NOT EXISTS (SELECT FROM forms.response r
                                                JOIN privacy.legal_hold h
                                                  ON h.tenant_id = r.tenant_id
                                                 AND h.person_id = r.respondent_person_id
                                                 AND h.lifted_at IS NULL
                                               WHERE r.tenant_id = n.tenant_id
                                                 AND r.id = n.response_id)
                            LIMIT batch_size));
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed > 0 THEN
      INSERT INTO app.audit_event
        (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
      VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
              'platform.retention.applied', 'platform.retention', retention_tenant,
              pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
    END IF;
    deleted := removed;
    RETURN NEXT;

    target := 'forms.response';
    DELETE FROM forms.response
     WHERE id = ANY (ARRAY(SELECT r.id FROM forms.response r
                            WHERE r.tenant_id = retention_tenant AND r.retain_until < cut_off
                              AND NOT EXISTS (SELECT FROM forms.respondent_token t
                                               WHERE t.tenant_id = r.tenant_id
                                                 AND t.response_id = r.id)
                              AND NOT EXISTS (SELECT FROM forms.response_note n
                                               WHERE n.tenant_id = r.tenant_id
                                                 AND n.response_id = r.id)
                              AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                               WHERE h.tenant_id = r.tenant_id
                                                 AND h.person_id = r.respondent_person_id
                                                 AND h.lifted_at IS NULL)
                            LIMIT batch_size));
  ELSIF policy = 'privacy_rights_request' OR policy = 'privacy_breach' THEN
    -- A year at least; six years unless the tenant has set its own period.
    SELECT p.days INTO setting_days
      FROM app.retention_policy p
     WHERE p.tenant_id = retention_tenant AND p.policy = apply_retention.policy;
    cut_off := pg_catalog.now()
      - pg_catalog.make_interval(days => GREATEST(365, COALESCE(setting_days, 2190)));

    IF policy = 'privacy_rights_request' THEN
      -- The requests to delete, with everything that hangs on them.
      due := ARRAY(SELECT r.id FROM privacy.rights_request r
                    WHERE r.tenant_id = retention_tenant AND r.clock_state = 'closed'
                      AND EXISTS (SELECT FROM privacy.request_clock_event e
                                   WHERE e.tenant_id = r.tenant_id AND e.request_id = r.id
                                     AND e.kind = 'closed' AND e.created_at < cut_off)
                      AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                       WHERE h.tenant_id = r.tenant_id
                                         AND h.person_id = r.subject_person_id
                                         AND h.lifted_at IS NULL)
                    LIMIT batch_size);
      target := 'privacy.request_message';
      DELETE FROM privacy.request_message
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.request_reminder';
      DELETE FROM privacy.request_reminder
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.request_task';
      DELETE FROM privacy.request_task
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.request_clock_event';
      DELETE FROM privacy.request_clock_event
       WHERE tenant_id = retention_tenant AND request_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.rights_request';
      DELETE FROM privacy.rights_request
       WHERE tenant_id = retention_tenant AND id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.legal_hold';
      DELETE FROM privacy.legal_hold
       WHERE id = ANY (ARRAY(SELECT h.id FROM privacy.legal_hold h
                              WHERE h.tenant_id = retention_tenant AND h.lifted_at < cut_off
                              LIMIT batch_size));
    ELSE
      -- A breach nobody has changed or assessed since, with its assessments.
      due := ARRAY(SELECT b.id FROM privacy.breach b
                    WHERE b.tenant_id = retention_tenant AND b.updated_at < cut_off
                      AND NOT EXISTS (SELECT FROM privacy.breach_assessment a
                                       WHERE a.tenant_id = b.tenant_id AND a.breach_id = b.id
                                         AND a.created_at >= cut_off)
                    LIMIT batch_size);
      target := 'privacy.breach_assessment';
      DELETE FROM privacy.breach_assessment
       WHERE tenant_id = retention_tenant AND breach_id = ANY (due);
      GET DIAGNOSTICS removed = ROW_COUNT;
      IF removed > 0 THEN
        INSERT INTO app.audit_event
          (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
        VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
                'platform.retention.applied', 'platform.retention', retention_tenant,
                pg_catalog.jsonb_build_object('policy', policy, 'target', target, 'deleted', removed));
      END IF;
      deleted := removed;
      anonymised := 0;
      RETURN NEXT;

      target := 'privacy.breach';
      DELETE FROM privacy.breach
       WHERE tenant_id = retention_tenant AND id = ANY (due);
    END IF;
  ELSIF policy = 'gift_aid_records' THEN
    -- Emptied and not deleted: the claim keeps its amounts, which name nobody.
    cut_off := pg_catalog.now() - interval '1 day';
    target := 'fundraising.claim_line';
    UPDATE fundraising.claim_line
       SET title = NULL, first_name = NULL, last_name = NULL, house = NULL, postcode = NULL,
           emptied_at = pg_catalog.now()
     WHERE id = ANY (ARRAY(SELECT l.id FROM fundraising.claim_line l
                            WHERE l.tenant_id = retention_tenant AND l.emptied_at IS NULL
                              AND l.keep_until < cut_off
                              AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                               WHERE h.tenant_id = l.tenant_id
                                                 AND h.person_id = l.donor_party_id
                                                 AND h.lifted_at IS NULL)
                            LIMIT batch_size));
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed > 0 THEN
      INSERT INTO app.audit_event
        (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
      VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system',
              'platform.retention.applied', 'platform.retention', retention_tenant,
              pg_catalog.jsonb_build_object('policy', policy, 'target', target,
                                            'anonymised', removed));
    END IF;
    deleted := 0;
    anonymised := removed;
    RETURN NEXT;

    -- One that still covers what its donor gives next stays while they are on record.
    target := 'fundraising.declaration';
    UPDATE fundraising.declaration
       SET title = NULL, first_name = NULL, last_name = NULL, house = NULL, address = NULL,
           postcode = NULL, emptied_at = pg_catalog.now()
     WHERE id = ANY (ARRAY(SELECT d.id FROM fundraising.declaration d
                             JOIN party.party p
                               ON p.tenant_id = d.tenant_id AND p.id = d.donor_party_id
                            WHERE d.tenant_id = retention_tenant AND d.emptied_at IS NULL
                              AND d.keep_until < cut_off
                              AND (d.gift_id IS NOT NULL OR d.ended_on IS NOT NULL
                                   OR p.status = 'erased')
                              AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                               WHERE h.tenant_id = d.tenant_id
                                                 AND h.person_id = d.donor_party_id
                                                 AND h.lifted_at IS NULL)
                            LIMIT batch_size));
    GET DIAGNOSTICS emptied = ROW_COUNT;
  ELSE
    minimum_days := CASE policy WHEN 'crm_import_rows' THEN 30 WHEN 'crm_import_jobs' THEN 90 END;
    IF minimum_days IS NULL THEN
      RAISE EXCEPTION 'No retention targets exist for this policy.'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT p.days INTO setting_days
      FROM app.retention_policy p
     WHERE p.tenant_id = retention_tenant AND p.policy = apply_retention.policy;
    cut_off := pg_catalog.now()
      - pg_catalog.make_interval(days => GREATEST(minimum_days, COALESCE(setting_days, 0)));

    IF policy = 'crm_import_rows' THEN
      target := 'crm.import_row';
      DELETE FROM crm.import_row
       WHERE id = ANY (ARRAY(SELECT r.id FROM crm.import_row r
                               JOIN crm.import_job j ON j.tenant_id = r.tenant_id AND j.id = r.job_id
                              WHERE r.tenant_id = retention_tenant AND j.updated_at < cut_off
                              LIMIT batch_size));
    ELSE
      target := 'crm.import_job';
      DELETE FROM crm.import_job
       WHERE id = ANY (ARRAY(SELECT j.id FROM crm.import_job j
                              WHERE j.tenant_id = retention_tenant AND j.updated_at < cut_off
                                AND NOT EXISTS (SELECT FROM crm.import_row r
                                                 WHERE r.tenant_id = j.tenant_id AND r.job_id = j.id)
                              LIMIT batch_size));
    END IF;
  END IF;
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF policy = 'gift_aid_records' THEN
    -- Its rows were emptied, and stay.
    removed := 0;
  END IF;

  IF removed > 0 OR emptied > 0 THEN
    INSERT INTO app.audit_event
      (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
    VALUES (retention_tenant, pg_catalog.gen_random_uuid(), 'system', 'platform.retention.applied',
            'platform.retention', retention_tenant,
            pg_catalog.jsonb_build_object('policy', policy, 'target', target)
              || CASE WHEN emptied > 0 THEN pg_catalog.jsonb_build_object('anonymised', emptied)
                      ELSE pg_catalog.jsonb_build_object('deleted', removed) END);
  END IF;
  deleted := removed;
  anonymised := emptied;
  RETURN NEXT;
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_apply_retention;
