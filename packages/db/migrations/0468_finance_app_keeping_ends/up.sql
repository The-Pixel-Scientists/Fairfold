-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0468, up: two records that were to be deleted once their time was
-- up, and never were.
--
-- A payee's bank details (ADR 0043). Details money was paid to are the record
-- of where it went, and go seven years after the last payment that used them.
-- Details no payment used go a year after they were turned down, stopped or
-- replaced. The row stays, with its ids, status and dates, as erasure leaves
-- it. The details a payee is paid to now stay however old they are, and so
-- does everything of somebody under a legal hold.
--
-- Emergency access to a restricted record (ADR 0037, ADR 0081). Each use has
-- carried the day its time is up since migration 0099, the audit log's own.
-- app.purge_expired_audit() now deletes it then, with its review, who was told
-- and the line on the case.

-- ------------------------------------------------------------ bank details

-- Whether a version's details have been kept for as long as they need to be.
CREATE FUNCTION finance.details_due(tenant_id uuid, version_id uuid)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT EXISTS (
    SELECT FROM finance.bank_account_version AS v
     WHERE v.tenant_id = details_due.tenant_id AND v.id = details_due.version_id
       AND v.details_deleted_at IS NULL
       AND NOT EXISTS (
         SELECT FROM finance.payment_run_item AS i
           JOIN finance.payment_run AS r ON r.tenant_id = i.tenant_id AND r.id = i.run_id
          WHERE i.tenant_id = v.tenant_id AND i.bank_account_version_id = v.id
            AND (r.paid_on IS NULL OR r.paid_on + interval '7 years' >= pg_catalog.now()))
       AND (party.is_erased(v.tenant_id, v.payee_party_id)
            OR (v.status IN ('rejected', 'withdrawn')
                AND v.closed_at < pg_catalog.now() - interval '1 year')
            OR (v.status = 'approved' AND EXISTS (
                  SELECT FROM finance.bank_account_version AS later
                   WHERE later.tenant_id = v.tenant_id
                     AND later.payee_party_id = v.payee_party_id
                     AND later.active_from > v.active_from
                     AND later.active_from < pg_catalog.now() - interval '1 year'
                     AND (later.status = 'approved' OR later.closed_at >= later.active_from))))
       AND NOT EXISTS (SELECT FROM privacy.legal_hold AS h
                        WHERE h.tenant_id = v.tenant_id AND h.person_id = v.payee_party_id
                          AND h.lifted_at IS NULL));
END;
REVOKE ALL ON FUNCTION finance.details_due(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.details_due(uuid, uuid) TO owner_app_apply_retention;

GRANT USAGE ON SCHEMA finance TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, payee_party_id, status, active_from, closed_at, account_number,
              details_deleted_at),
      UPDATE (account_number)
   ON finance.bank_account_version TO owner_app_apply_retention;
GRANT SELECT (tenant_id, run_id, bank_account_version_id) ON finance.payment_run_item
   TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, paid_on) ON finance.payment_run
   TO owner_app_apply_retention;
CREATE POLICY retention_clear ON finance.bank_account_version AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (finance.details_due(tenant_id, id))
  WITH CHECK (true);

-- What may change on a version, and when. As migration 0393 left it, but for
-- the retention sweep.
CREATE OR REPLACE FUNCTION finance.check_bank_account_version_update()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  request record;
  actor uuid;
BEGIN
  IF NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.payee_party_id, NEW.proposed_by, NEW.proposed_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.payee_party_id, OLD.proposed_by, OLD.proposed_at) THEN
    RAISE EXCEPTION 'A version keeps its payee and who entered it.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_fixed';
  END IF;

  -- Deleting the details keeps the row with its ids, status and codes. A
  -- rejected or withdrawn version's may go at any time; any version of an
  -- erased payee's may go when erasure runs (migration 0391), and any whose
  -- time is up when the retention sweep does (migration 0468). Before then, a
  -- version a run paid keeps its details (refuse_paid_details_deletion).
  IF OLD.details_deleted_at IS NULL AND NEW.account_number IS NULL THEN
    IF (OLD.status NOT IN ('rejected', 'withdrawn')
        AND current_user <> 'owner_app_apply_retention'
        AND NOT party.is_erased(OLD.tenant_id, OLD.payee_party_id))
       OR NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Only a rejected or withdrawn version can have its details deleted.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_details_kept';
    END IF;
    NEW.account_name := NULL;
    NEW.sort_code := NULL;
    NEW.roll_number := NULL;
    NEW.bank_code := NULL;
    NEW.bic := NULL;
    NEW.key_version := NULL;
    NEW.account_last4 := NULL;
    NEW.fingerprint := NULL;
    NEW.cop_name := NULL;
    NEW.details_deleted_at := pg_catalog.now();
    RETURN NEW;
  END IF;
  IF (NEW.account_name, NEW.sort_code, NEW.account_number, NEW.roll_number, NEW.key_version,
      NEW.account_last4, NEW.fingerprint, NEW.details_deleted_at, NEW.kind, NEW.country,
      NEW.bic, NEW.bank_code)
     IS DISTINCT FROM
     (OLD.account_name, OLD.sort_code, OLD.account_number, OLD.roll_number, OLD.key_version,
      OLD.account_last4, OLD.fingerprint, OLD.details_deleted_at, OLD.kind, OLD.country,
      OLD.bic, OLD.bank_code) THEN
    RAISE EXCEPTION 'The details of a version never change. Enter a new version instead.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_fixed';
  END IF;
  IF (NEW.cop_result, NEW.cop_name) IS DISTINCT FROM (OLD.cop_result, OLD.cop_name)
     AND (OLD.status <> 'proposed' OR NEW.status <> 'proposed') THEN
    RAISE EXCEPTION 'A Confirmation of Payee result is recorded only while the change waits.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_cop_open';
  END IF;

  IF NEW.status = OLD.status THEN
    IF (NEW.approved_at, NEW.active_from, NEW.closed_by, NEW.closed_at, NEW.close_reason)
       IS DISTINCT FROM
       (OLD.approved_at, OLD.active_from, OLD.closed_by, OLD.closed_at, OLD.close_reason) THEN
      RAISE EXCEPTION 'Only a change of status sets when a version was approved or closed.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_fixed';
    END IF;
    RETURN NEW;
  END IF;

  actor := finance.acting_member(false);
  SELECT r.status, r.requested_by INTO request
    FROM finance.bank_account_version_approval l
    JOIN app.approval_request r ON r.tenant_id = l.tenant_id AND r.id = l.approval_request_id
   WHERE l.tenant_id = NEW.tenant_id AND l.version_id = NEW.id;

  IF OLD.status = 'proposed' AND NEW.status = 'approved' THEN
    IF request.status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'A version is approved only once its approval request is.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_approval_needed';
    END IF;
    IF EXISTS (
      SELECT FROM finance.bank_account_version_approval l
        JOIN app.approval_decision d
          ON d.tenant_id = l.tenant_id AND d.request_id = l.approval_request_id
       WHERE l.tenant_id = NEW.tenant_id AND l.version_id = NEW.id AND d.outcome = 'approve'
         AND NOT EXISTS (SELECT FROM finance.bank_account_verification v
                          WHERE v.tenant_id = d.tenant_id AND v.version_id = NEW.id
                            AND v.verified_by = d.decided_by)) THEN
      RAISE EXCEPTION 'Each approver must record how they verified the change.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_verification_needed';
    END IF;
    NEW.approved_at := pg_catalog.now();
    NEW.active_from := finance.add_working_days(NEW.approved_at, 3);
    NEW.closed_by := NULL;
    NEW.closed_at := NULL;
    NEW.close_reason := NULL;
  ELSIF OLD.status = 'proposed' AND NEW.status = 'rejected' THEN
    IF request.status IS DISTINCT FROM 'rejected' THEN
      RAISE EXCEPTION 'A version is rejected only once its approval request is.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_approval_needed';
    END IF;
    NEW.closed_by := actor;
    NEW.closed_at := pg_catalog.now();
    NEW.close_reason := NULL;
  ELSIF OLD.status = 'proposed' AND NEW.status = 'withdrawn' THEN
    -- With a request, only its own withdrawal withdraws the version; a
    -- version nobody asked approval for is withdrawn by whoever entered it.
    IF (request.status IS NOT NULL AND request.status <> 'withdrawn')
       OR (request.status IS NULL AND actor <> OLD.proposed_by) THEN
      RAISE EXCEPTION 'A waiting version is withdrawn by withdrawing its approval request.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_approval_needed';
    END IF;
    NEW.closed_by := actor;
    NEW.closed_at := pg_catalog.now();
  ELSIF OLD.status = 'approved' AND NEW.status = 'withdrawn' THEN
    -- Anyone who may approve can stop a version, before its first use or after.
    NEW.closed_by := actor;
    NEW.closed_at := pg_catalog.now();
    NEW.approved_at := OLD.approved_at;
    NEW.active_from := OLD.active_from;
  ELSE
    RAISE EXCEPTION 'A version cannot go from % to %.', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_transition';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION finance.refuse_paid_details_deletion()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.account_number IS NOT NULL AND NEW.account_number IS NULL
     AND current_user <> 'owner_app_apply_retention'
     AND EXISTS (SELECT FROM finance.payment_run_item i
                  WHERE i.tenant_id = OLD.tenant_id AND i.bank_account_version_id = OLD.id) THEN
    RAISE EXCEPTION 'A version that a payment run pays keeps its details.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_account_version_details_kept';
  END IF;
  RETURN NEW;
END
$function$;

-- Clears at most so many versions and says how many. Setting the number to
-- null is how details are deleted: the trigger above clears the rest.
CREATE FUNCTION finance.clear_due_details(at_most integer)
  RETURNS TABLE (target text, deleted integer, anonymised integer)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  clear_tenant CONSTANT uuid := app.current_tenant_id();
BEGIN
  target := 'finance.bank_account_version';
  UPDATE finance.bank_account_version AS v SET account_number = NULL
   WHERE v.tenant_id = clear_tenant
     AND v.id = ANY (ARRAY(SELECT d.id FROM finance.bank_account_version AS d
                            WHERE d.tenant_id = clear_tenant AND d.details_deleted_at IS NULL
                              AND finance.details_due(d.tenant_id, d.id)
                            ORDER BY d.id
                            LIMIT clear_due_details.at_most));
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;
END
$function$;
REVOKE ALL ON FUNCTION finance.clear_due_details(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.clear_due_details(integer) TO owner_app_apply_retention;

-- Replaced as its owner, so it keeps its owner and grants (ADR 0023). The
-- other targets are as migration 0467 wrote them.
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

  -- Volunteers, Membership and Payments each work out what is due and clear it,
  -- as this function's owner. The conditions keep the others from running at all.
  IF policy IN ('volunteer_records', 'member_writing', 'bank_details') THEN
    FOR target, deleted, anonymised IN
      SELECT c.target, c.deleted, c.anonymised FROM volunteers.clear_due_records(200) AS c
       WHERE policy = 'volunteer_records'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM membership.clear_due_writing(200) AS c
       WHERE policy = 'member_writing'
      UNION ALL
      SELECT c.target, c.deleted, c.anonymised FROM finance.clear_due_details(200) AS c
       WHERE policy = 'bank_details'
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
      -- A copy handed to somebody goes long before the request does.
      target := 'privacy.request_file';
      DELETE FROM privacy.request_file
       WHERE id = ANY (ARRAY(SELECT f.id FROM privacy.request_file f
                               JOIN privacy.rights_request r
                                 ON r.tenant_id = f.tenant_id AND r.id = f.request_id
                              WHERE f.tenant_id = retention_tenant
                                AND f.created_at < pg_catalog.now() - interval '90 days'
                                AND NOT EXISTS (SELECT FROM privacy.legal_hold h
                                                 WHERE h.tenant_id = r.tenant_id
                                                   AND h.person_id = r.subject_person_id
                                                   AND h.lifted_at IS NULL)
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
                      AND NOT EXISTS (SELECT FROM privacy.request_file f
                                       WHERE f.tenant_id = r.tenant_id AND f.request_id = r.id)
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

-- -------------------------------------------------------- emergency access

-- A case never loses the last person on it. Emergency access never was one.
DROP TRIGGER keep_somebody ON cases.case_access;
CREATE TRIGGER keep_somebody BEFORE DELETE ON cases.case_access
  FOR EACH ROW WHEN (OLD.kind <> 'break_glass') EXECUTE FUNCTION cases.keep_somebody();

GRANT USAGE ON SCHEMA cases TO owner_app_purge_expired_audit;
GRANT SELECT (tenant_id, id, retain_until), DELETE ON app.break_glass
   TO owner_app_purge_expired_audit;
GRANT SELECT (tenant_id, break_glass_id), DELETE ON app.break_glass_review
   TO owner_app_purge_expired_audit;
GRANT SELECT (tenant_id, break_glass_id), DELETE ON app.access_alert
   TO owner_app_purge_expired_audit;
GRANT SELECT (tenant_id, break_glass_id), DELETE ON cases.case_access
   TO owner_app_purge_expired_audit;

CREATE POLICY purge_expired_delete ON app.break_glass AS PERMISSIVE FOR DELETE
  TO owner_app_purge_expired_audit
  USING (tenant_id = app.current_tenant_id() AND retain_until < now());
CREATE POLICY purge_expired_delete ON app.break_glass_review AS PERMISSIVE FOR DELETE
  TO owner_app_purge_expired_audit
  USING (tenant_id = app.current_tenant_id() AND EXISTS (
    SELECT FROM app.break_glass AS g
     WHERE g.tenant_id = break_glass_review.tenant_id AND g.id = break_glass_id
       AND g.retain_until < now()));
CREATE POLICY purge_expired_delete ON app.access_alert AS RESTRICTIVE FOR DELETE
  TO owner_app_purge_expired_audit
  USING (EXISTS (
    SELECT FROM app.break_glass AS g
     WHERE g.tenant_id = access_alert.tenant_id AND g.id = break_glass_id
       AND g.retain_until < now()));
CREATE POLICY purge_expired_delete ON cases.case_access AS RESTRICTIVE FOR DELETE
  TO owner_app_purge_expired_audit
  USING (EXISTS (
    SELECT FROM app.break_glass AS g
     WHERE g.tenant_id = case_access.tenant_id AND g.id = break_glass_id
       AND g.retain_until < now()));

GRANT CREATE ON SCHEMA app TO owner_app_purge_expired_audit;
SET LOCAL ROLE owner_app_purge_expired_audit;

CREATE OR REPLACE FUNCTION app.purge_expired_audit()
  RETURNS integer
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  batch_size CONSTANT integer := 1000;
  -- A multiple of batch_size. The caller calls again while a call returns it.
  max_rows CONSTANT integer := 10000;
  purge_tenant CONSTANT uuid := app.current_tenant_id();
  deleted integer;
  total integer := 0;
  grants uuid[];
BEGIN
  -- Emergency access is kept as long as the audit events about it.
  IF purge_tenant IS NOT NULL THEN
    grants := ARRAY(SELECT g.id FROM app.break_glass AS g
                     WHERE g.tenant_id = purge_tenant AND g.retain_until < pg_catalog.now()
                     ORDER BY g.retain_until LIMIT batch_size);
    IF pg_catalog.cardinality(grants) > 0 THEN
      DELETE FROM cases.case_access
       WHERE tenant_id = purge_tenant AND break_glass_id = ANY (grants);
      DELETE FROM app.access_alert
       WHERE tenant_id = purge_tenant AND break_glass_id = ANY (grants);
      DELETE FROM app.break_glass_review
       WHERE tenant_id = purge_tenant AND break_glass_id = ANY (grants);
      DELETE FROM app.break_glass WHERE tenant_id = purge_tenant AND id = ANY (grants);
      GET DIAGNOSTICS deleted = ROW_COUNT;
      INSERT INTO app.audit_event
        (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
      VALUES (purge_tenant, pg_catalog.gen_random_uuid(), 'system', 'platform.retention.applied',
              'platform.retention', purge_tenant,
              pg_catalog.jsonb_build_object('policy', 'audit', 'target', 'app.break_glass',
                                            'deleted', deleted));
    END IF;
  END IF;

  -- Each batch takes its ids first, so the delete finds them by primary key.
  LOOP
    IF purge_tenant IS NULL THEN
      DELETE FROM auth.audit_event
       WHERE id = ANY (ARRAY(SELECT e.id FROM auth.audit_event AS e
                              WHERE e.retain_until < pg_catalog.now()
                              ORDER BY e.retain_until LIMIT batch_size));
    ELSE
      DELETE FROM app.audit_event
       WHERE id = ANY (ARRAY(SELECT e.id FROM app.audit_event AS e
                              WHERE e.tenant_id = purge_tenant
                                AND e.retain_until < pg_catalog.now()
                              ORDER BY e.retain_until LIMIT batch_size));
    END IF;
    GET DIAGNOSTICS deleted = ROW_COUNT;
    total := total + deleted;
    EXIT WHEN deleted < batch_size OR total >= max_rows;
  END LOOP;

  IF purge_tenant IS NULL THEN
    INSERT INTO auth.audit_event (request_id, code, purged_count)
    VALUES (pg_catalog.gen_random_uuid(), 'audit_purged', total);
  ELSE
    INSERT INTO app.audit_event
      (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
    VALUES (purge_tenant, pg_catalog.gen_random_uuid(), 'system', 'platform.audit_event.purged',
            'platform.audit_event', purge_tenant, pg_catalog.jsonb_build_object('count', total));
  END IF;
  RETURN total;
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_purge_expired_audit;
