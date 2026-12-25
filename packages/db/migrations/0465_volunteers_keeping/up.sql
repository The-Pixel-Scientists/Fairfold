-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0465, up: how long a volunteer's record is kept after they stop
-- (ADR 0076). Until now it was kept until the person was erased.
--
-- An organisation may say how many years. With none given nothing goes, so
-- an organisation that updates loses nothing it did not ask to. The years
-- run from the day someone left volunteering, or, where nobody marked them
-- as having left, from the day the last of their roles ended, so somebody
-- turned away is not kept for ever. Somebody who came back is kept at least
-- so long after that day, whether or not they are given a role.
--
-- volunteers.clear_due_records() then takes away who they were and what
-- anybody wrote about them: the link to the person, notes and messages,
-- references and checks, thank-yous, and receipts with their files, and
-- their own account wherever a row says it was they who made or changed it.
-- The roles, days, hours and amounts stay for the organisation's figures and
-- name nobody. It leaves anyone under a legal hold, and anyone with a claim
-- to settle or hours to confirm. The nightly sweep reaches it through
-- app.apply_retention('volunteer_records'), whose owner alone may call it.
-- The answers sent with a role's form are Forms' own, and go when that
-- form's keeping time is up.

ALTER TABLE volunteers.setting
  ADD COLUMN keep_years integer CONSTRAINT setting_keep_years CHECK (keep_years BETWEEN 1 AND 50);
GRANT INSERT (keep_years), UPDATE (keep_years) ON volunteers.setting TO app_api;

ALTER TABLE volunteers.volunteer
  ALTER COLUMN person_id DROP NOT NULL,
  ALTER COLUMN created_by DROP NOT NULL,
  ALTER COLUMN updated_by DROP NOT NULL,
  ADD COLUMN back_on date,
  ADD COLUMN cleared_at timestamptz,
  ADD CONSTRAINT volunteer_cleared CHECK (
    (person_id IS NULL) = (cleared_at IS NOT NULL) AND (cleared_at IS NULL OR note = '')
    AND (cleared_at IS NOT NULL OR num_nulls(created_by, updated_by) = 0));

GRANT UPDATE (back_on) ON volunteers.volunteer TO app_api;

-- Whoever applied, booked, logged or claimed on the portal made the row
-- themselves. Clearing takes that away; a row always starts with somebody.
ALTER TABLE volunteers.involvement
  ALTER COLUMN created_by DROP NOT NULL, ALTER COLUMN updated_by DROP NOT NULL;
ALTER TABLE volunteers.stage_move ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE volunteers.booking
  ALTER COLUMN created_by DROP NOT NULL, ALTER COLUMN updated_by DROP NOT NULL;
ALTER TABLE volunteers.hours
  ALTER COLUMN created_by DROP NOT NULL, ALTER COLUMN updated_by DROP NOT NULL;
ALTER TABLE volunteers.expense_claim
  ALTER COLUMN created_by DROP NOT NULL, ALTER COLUMN updated_by DROP NOT NULL;
ALTER TABLE volunteers.expense_item ALTER COLUMN created_by DROP NOT NULL;

-- The day the years run from, or null for someone who has not stopped. A
-- person with no role and no leaving day has not.
CREATE FUNCTION volunteers.stopped_on(tenant_id uuid, volunteer_id uuid, left_on date, back_on date)
  RETURNS date
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT COALESCE(stopped_on.left_on,
                  (SELECT CASE WHEN bool_and(i.ended_on IS NOT NULL)
                               THEN GREATEST(max(i.ended_on), stopped_on.back_on) END
                     FROM volunteers.involvement AS i
                    WHERE i.tenant_id = stopped_on.tenant_id
                      AND i.volunteer_id = stopped_on.volunteer_id));
END;
REVOKE ALL ON FUNCTION volunteers.stopped_on(uuid, uuid, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION volunteers.stopped_on(uuid, uuid, date, date)
   TO app_api, owner_app_apply_retention;

CREATE FUNCTION volunteers.is_cleared(tenant_id uuid, volunteer_id uuid)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT EXISTS (SELECT FROM volunteers.volunteer AS v
                  WHERE v.tenant_id = is_cleared.tenant_id AND v.id = is_cleared.volunteer_id
                    AND v.cleared_at IS NOT NULL);
END;
REVOKE ALL ON FUNCTION volunteers.is_cleared(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION volunteers.is_cleared(uuid, uuid) TO owner_app_apply_retention;

-- As migration 0410 wrote them, and a cleared record is closed as an erased
-- one is: only what clearing empties may still be emptied.
CREATE OR REPLACE FUNCTION volunteers.keep_erased()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erased CONSTANT jsonb := TG_ARGV[0]::jsonb;
  new_row CONSTANT jsonb := pg_catalog.to_jsonb(NEW) - 'updated_at';
  old_row CONSTANT jsonb := pg_catalog.to_jsonb(OLD) - 'updated_at';
  person uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT EXISTS (
       SELECT FROM pg_catalog.jsonb_each(new_row) AS n
        WHERE n.value IS DISTINCT FROM old_row -> n.key
          AND (NOT erased ? n.key OR n.value IS DISTINCT FROM erased -> n.key)
          AND NOT (TG_NARGS > 2 AND n.key = TG_ARGV[2] AND old_row -> n.key = 'null')) THEN
    RETURN NEW;
  END IF;
  SELECT v.person_id INTO person
    FROM volunteers.volunteer AS v
   WHERE v.tenant_id = NEW.tenant_id
     AND v.id = (COALESCE(old_row, new_row) ->> TG_ARGV[1])::uuid;
  IF FOUND AND person IS NULL THEN
    RAISE EXCEPTION 'A record that has been cleared never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF person IS NOT NULL AND party.is_erased(NEW.tenant_id, person) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION volunteers.keep_move()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  person uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.note <> '' OR (NEW.created_by IS NOT NULL AND NEW.created_by <> OLD.created_by)
       OR pg_catalog.to_jsonb(NEW) - '{note,created_by}'::text[]
          IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - '{note,created_by}'::text[] THEN
      RAISE EXCEPTION 'A move between stages is kept as it was made.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
  END IF;
  SELECT v.person_id INTO person
    FROM volunteers.involvement AS i
    JOIN volunteers.volunteer AS v ON v.tenant_id = i.tenant_id AND v.id = i.volunteer_id
   WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.involvement_id;
  IF FOUND AND person IS NULL THEN
    RAISE EXCEPTION 'A record that has been cleared never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF person IS NOT NULL AND party.is_erased(NEW.tenant_id, person) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

-- As migrations 0410 and 0411 made them, but clearing takes away whose own
-- account made or changed the row.
CREATE OR REPLACE TRIGGER keep_erased BEFORE UPDATE ON volunteers.volunteer
  FOR EACH ROW EXECUTE FUNCTION
    volunteers.keep_erased('{"note": "", "created_by": null, "updated_by": null}', 'id', 'left_on');
CREATE OR REPLACE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON volunteers.involvement
  FOR EACH ROW EXECUTE FUNCTION
    volunteers.keep_erased(
      '{"message": "", "response_id": null, "created_by": null, "updated_by": null}',
      'volunteer_id', 'ended_on');
CREATE OR REPLACE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON volunteers.hours
  FOR EACH ROW EXECUTE FUNCTION
    volunteers.keep_erased(
      '{"note": "", "return_note": "", "created_by": null, "updated_by": null}', 'volunteer_id');
CREATE OR REPLACE TRIGGER keep_erased BEFORE INSERT OR UPDATE ON volunteers.expense_claim
  FOR EACH ROW EXECUTE FUNCTION
    volunteers.keep_erased(
      '{"note": "", "return_note": "", "created_by": null, "updated_by": null}', 'volunteer_id');

CREATE OR REPLACE FUNCTION volunteers.check_item_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  item volunteers.expense_item;
  claim_status text;
  person uuid;
BEGIN
  item := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  IF TG_OP = 'UPDATE' AND NEW.detail = ''
     AND (NEW.created_by IS NULL OR NEW.created_by = OLD.created_by)
     AND pg_catalog.to_jsonb(NEW) - '{detail,created_by}'::text[]
         = pg_catalog.to_jsonb(OLD) - '{detail,created_by}'::text[] THEN
    RETURN NEW;
  END IF;
  SELECT c.status, v.person_id INTO claim_status, person
    FROM volunteers.expense_claim AS c
    JOIN volunteers.volunteer AS v ON v.tenant_id = c.tenant_id AND v.id = c.volunteer_id
   WHERE c.tenant_id = item.tenant_id AND c.id = item.claim_id;
  IF claim_status NOT IN ('claimed', 'returned') THEN
    RAISE EXCEPTION 'A claim that was asked for keeps its lines.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expense_item_fixed';
  END IF;
  IF person IS NOT NULL AND party.is_erased(item.tenant_id, person) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN item;
END
$function$;

-- As migration 0462 wrote it, but a cleared volunteer's receipts may go.
CREATE OR REPLACE FUNCTION volunteers.check_receipt_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  receipt volunteers.receipt;
  claim_status text;
  person uuid;
BEGIN
  receipt := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT c.status, v.person_id INTO claim_status, person
    FROM volunteers.expense_claim AS c
    JOIN volunteers.volunteer AS v ON v.tenant_id = c.tenant_id AND v.id = c.volunteer_id
   WHERE c.tenant_id = receipt.tenant_id AND c.id = receipt.claim_id;
  -- A cleared volunteer's receipts only ever go.
  IF FOUND AND person IS NULL THEN
    IF TG_OP = 'DELETE' THEN
      RETURN receipt;
    END IF;
    RAISE EXCEPTION 'A record that has been cleared never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF person IS NOT NULL AND party.is_erased(receipt.tenant_id, person) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF claim_status NOT IN ('claimed', 'returned') THEN
    RAISE EXCEPTION 'A claim that was asked for keeps its receipts.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipt_fixed';
  END IF;
  RETURN receipt;
END
$function$;

-- What the function below needs and no more, and a policy on each table that
-- holds even its owner to people whose time is up.
GRANT USAGE ON SCHEMA volunteers TO owner_app_apply_retention;
-- party.is_erased()'s owner grants its right (ADR 0023).
SET LOCAL ROLE owner_party_is_erased;
GRANT EXECUTE ON FUNCTION party.is_erased(uuid, uuid) TO owner_app_apply_retention;
RESET ROLE;
-- Whose own account is whose.
GRANT SELECT (tenant_id, id, user_id) ON app.membership TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, user_id) ON party.person TO owner_app_apply_retention;
GRANT SELECT (tenant_id, keep_years) ON volunteers.setting TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, person_id, left_on, back_on, note, cleared_at, created_by, updated_by),
      UPDATE (person_id, note, cleared_at, created_by, updated_by)
   ON volunteers.volunteer TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, volunteer_id, ended_on, message, response_id, created_by, updated_by),
      UPDATE (message, response_id, created_by, updated_by)
   ON volunteers.involvement TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, involvement_id, note, created_by), UPDATE (note, created_by)
   ON volunteers.stage_move TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, volunteer_id, created_by, updated_by), UPDATE (created_by, updated_by)
   ON volunteers.booking TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, volunteer_id), DELETE ON volunteers.evidence TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, volunteer_id), DELETE ON volunteers.thanks TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, volunteer_id, status, note, return_note, created_by, updated_by),
      UPDATE (note, return_note, created_by, updated_by)
   ON volunteers.hours TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, volunteer_id, status, note, return_note, created_by, updated_by),
      UPDATE (note, return_note, created_by, updated_by)
   ON volunteers.expense_claim TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, claim_id, detail, created_by), UPDATE (detail, created_by)
   ON volunteers.expense_item TO owner_app_apply_retention;
GRANT SELECT (tenant_id, id, claim_id), DELETE ON volunteers.receipt TO owner_app_apply_retention;

CREATE POLICY retention_clear ON volunteers.volunteer AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (cleared_at IS NULL
         AND volunteers.stopped_on(tenant_id, id, left_on, back_on)
             < (now() - make_interval(years => (SELECT s.keep_years FROM volunteers.setting AS s
                                                 WHERE s.tenant_id = volunteer.tenant_id)))::date)
  WITH CHECK (cleared_at IS NOT NULL);
CREATE POLICY retention_clear ON volunteers.involvement AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (volunteers.is_cleared(tenant_id, volunteer_id));
CREATE POLICY retention_clear ON volunteers.stage_move AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (EXISTS (SELECT FROM volunteers.involvement AS i
                  WHERE i.tenant_id = stage_move.tenant_id AND i.id = stage_move.involvement_id
                    AND volunteers.is_cleared(i.tenant_id, i.volunteer_id)));
CREATE POLICY retention_clear ON volunteers.evidence AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (volunteers.is_cleared(tenant_id, volunteer_id));
CREATE POLICY retention_clear ON volunteers.thanks AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (volunteers.is_cleared(tenant_id, volunteer_id));
CREATE POLICY retention_clear ON volunteers.booking AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (volunteers.is_cleared(tenant_id, volunteer_id));
CREATE POLICY retention_clear ON volunteers.hours AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (volunteers.is_cleared(tenant_id, volunteer_id));
CREATE POLICY retention_clear ON volunteers.expense_claim AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (volunteers.is_cleared(tenant_id, volunteer_id));
CREATE POLICY retention_clear ON volunteers.expense_item AS RESTRICTIVE FOR UPDATE
  TO owner_app_apply_retention
  USING (EXISTS (SELECT FROM volunteers.expense_claim AS c
                  WHERE c.tenant_id = expense_item.tenant_id AND c.id = expense_item.claim_id
                    AND volunteers.is_cleared(c.tenant_id, c.volunteer_id)));
CREATE POLICY retention_clear ON volunteers.receipt AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (EXISTS (SELECT FROM volunteers.expense_claim AS c
                  WHERE c.tenant_id = receipt.tenant_id AND c.id = receipt.claim_id
                    AND volunteers.is_cleared(c.tenant_id, c.volunteer_id)));

-- Clears at most so many volunteers and says what it changed in each table.
-- The volunteer goes first, because that is what opens the rest to it. Being
-- marked as having left, or coming back, waits for the row and is read again.
CREATE FUNCTION volunteers.clear_due_records(at_most integer)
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
  own uuid[];
BEGIN
  SELECT s.keep_years INTO years FROM volunteers.setting AS s WHERE s.tenant_id = clear_tenant;
  IF years IS NOT NULL THEN
    due := ARRAY(
      SELECT v.id FROM volunteers.volunteer AS v
       WHERE v.tenant_id = clear_tenant AND v.cleared_at IS NULL
         AND volunteers.stopped_on(v.tenant_id, v.id, v.left_on, v.back_on)
             < (pg_catalog.now() - pg_catalog.make_interval(years => years))::date
         AND NOT EXISTS (SELECT FROM party.party AS p
                          WHERE p.tenant_id = v.tenant_id AND p.id = v.person_id
                            AND p.status = 'erased')
         AND NOT EXISTS (SELECT FROM privacy.legal_hold AS h
                          WHERE h.tenant_id = v.tenant_id AND h.person_id = v.person_id
                            AND h.lifted_at IS NULL)
         AND NOT EXISTS (SELECT FROM volunteers.expense_claim AS c
                          WHERE c.tenant_id = v.tenant_id AND c.volunteer_id = v.id
                            AND c.status IN ('claimed', 'returned', 'asked', 'approved'))
         AND NOT EXISTS (SELECT FROM volunteers.hours AS h
                          WHERE h.tenant_id = v.tenant_id AND h.volunteer_id = v.id
                            AND h.status = 'logged')
       ORDER BY v.id
       LIMIT clear_due_records.at_most
         FOR UPDATE OF v);
  END IF;
  -- Read before the link to the person goes.
  own := ARRAY(
    SELECT m.id FROM volunteers.volunteer AS v
      JOIN party.person AS p ON p.tenant_id = v.tenant_id AND p.id = v.person_id
      JOIN app.membership AS m ON m.tenant_id = p.tenant_id AND m.user_id = p.user_id
     WHERE v.tenant_id = clear_tenant AND v.id = ANY (due));

  target := 'volunteers.volunteer';
  UPDATE volunteers.volunteer AS v
     SET person_id = NULL, note = '', cleared_at = pg_catalog.now(),
         created_by = CASE WHEN v.created_by <> ALL (own) THEN v.created_by END,
         updated_by = CASE WHEN v.updated_by <> ALL (own) THEN v.updated_by END
   WHERE v.tenant_id = clear_tenant AND v.id = ANY (due);
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'volunteers.involvement';
  UPDATE volunteers.involvement AS i
     SET message = '', response_id = NULL,
         created_by = CASE WHEN i.created_by <> ALL (own) THEN i.created_by END,
         updated_by = CASE WHEN i.updated_by <> ALL (own) THEN i.updated_by END
   WHERE i.tenant_id = clear_tenant AND i.volunteer_id = ANY (due)
     AND (i.message <> '' OR i.response_id IS NOT NULL
          OR i.created_by = ANY (own) OR i.updated_by = ANY (own));
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'volunteers.stage_move';
  UPDATE volunteers.stage_move AS m
     SET note = '', created_by = CASE WHEN m.created_by <> ALL (own) THEN m.created_by END
    FROM volunteers.involvement AS i
   WHERE i.tenant_id = clear_tenant AND i.volunteer_id = ANY (due)
     AND m.tenant_id = i.tenant_id AND m.involvement_id = i.id
     AND (m.note <> '' OR m.created_by = ANY (own));
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'volunteers.evidence';
  DELETE FROM volunteers.evidence AS e
   WHERE e.tenant_id = clear_tenant AND e.volunteer_id = ANY (due);
  GET DIAGNOSTICS deleted = ROW_COUNT;
  anonymised := 0;
  RETURN NEXT;

  target := 'volunteers.thanks';
  DELETE FROM volunteers.thanks AS t
   WHERE t.tenant_id = clear_tenant AND t.volunteer_id = ANY (due);
  GET DIAGNOSTICS deleted = ROW_COUNT;
  anonymised := 0;
  RETURN NEXT;

  target := 'volunteers.booking';
  UPDATE volunteers.booking AS b
     SET created_by = CASE WHEN b.created_by <> ALL (own) THEN b.created_by END,
         updated_by = CASE WHEN b.updated_by <> ALL (own) THEN b.updated_by END
   WHERE b.tenant_id = clear_tenant AND b.volunteer_id = ANY (due)
     AND (b.created_by = ANY (own) OR b.updated_by = ANY (own));
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'volunteers.hours';
  UPDATE volunteers.hours AS h
     SET note = '', return_note = '',
         created_by = CASE WHEN h.created_by <> ALL (own) THEN h.created_by END,
         updated_by = CASE WHEN h.updated_by <> ALL (own) THEN h.updated_by END
   WHERE h.tenant_id = clear_tenant AND h.volunteer_id = ANY (due)
     AND (h.note <> '' OR h.return_note <> ''
          OR h.created_by = ANY (own) OR h.updated_by = ANY (own));
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'volunteers.expense_item';
  UPDATE volunteers.expense_item AS n
     SET detail = '', created_by = CASE WHEN n.created_by <> ALL (own) THEN n.created_by END
    FROM volunteers.expense_claim AS c
   WHERE c.tenant_id = clear_tenant AND c.volunteer_id = ANY (due)
     AND n.tenant_id = c.tenant_id AND n.claim_id = c.id
     AND (n.detail <> '' OR n.created_by = ANY (own));
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;

  target := 'volunteers.receipt';
  -- The trigger releases each file, and the file sweep deletes it.
  DELETE FROM volunteers.receipt AS r
   USING volunteers.expense_claim AS c
   WHERE c.tenant_id = clear_tenant AND c.volunteer_id = ANY (due)
     AND r.tenant_id = c.tenant_id AND r.claim_id = c.id;
  GET DIAGNOSTICS deleted = ROW_COUNT;
  anonymised := 0;
  RETURN NEXT;

  target := 'volunteers.expense_claim';
  UPDATE volunteers.expense_claim AS c
     SET note = '', return_note = '',
         created_by = CASE WHEN c.created_by <> ALL (own) THEN c.created_by END,
         updated_by = CASE WHEN c.updated_by <> ALL (own) THEN c.updated_by END
   WHERE c.tenant_id = clear_tenant AND c.volunteer_id = ANY (due)
     AND (c.note <> '' OR c.return_note <> ''
          OR c.created_by = ANY (own) OR c.updated_by = ANY (own));
  GET DIAGNOSTICS anonymised = ROW_COUNT;
  deleted := 0;
  RETURN NEXT;
END
$function$;
REVOKE ALL ON FUNCTION volunteers.clear_due_records(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION volunteers.clear_due_records(integer) TO owner_app_apply_retention;

-- Replaced as its owner, so it keeps its owner and grants (ADR 0023). The
-- earlier targets are as migration 0458 wrote them.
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

  -- Volunteers works out who is due and clears them, as this function's owner.
  IF policy = 'volunteer_records' THEN
    FOR target, deleted, anonymised IN
      SELECT c.target, c.deleted, c.anonymised FROM volunteers.clear_due_records(200) AS c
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
