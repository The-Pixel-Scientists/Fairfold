-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0458, up: running a form, and following its responses up (issue
-- 423). A form could open and close by date and nothing else, and its
-- responses were a list nobody could work through.
--
-- A form gains:
--   response_limit  places: once this many responses are in, not counting
--                   any marked as spam, it takes no more
--   one_each        one response from each person, for forms people sign in
--                   to answer, the only ones where a person is known
--   closed_message  what someone who comes too late reads
--   send_receipt    an email to a signed-in person when their response is in
--   follow_up       staff work through its responses
-- and archiving, which no route used, can be undone.
--
-- A response gains how far staff have got with it, who has it, and notes. A
-- member may watch a form and be emailed about new responses. Queues send
-- the emails, and jobs carry ids only.

ALTER TABLE forms.form
  ADD COLUMN response_limit integer
    CONSTRAINT form_response_limit CHECK (response_limit BETWEEN 1 AND 100000),
  ADD COLUMN one_each boolean NOT NULL DEFAULT false,
  ADD COLUMN closed_message text NOT NULL DEFAULT ''
    CONSTRAINT form_closed_message_length CHECK (char_length(closed_message) <= 2000)
    CONSTRAINT form_closed_message_text CHECK (closed_message !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  ADD COLUMN send_receipt boolean NOT NULL DEFAULT false,
  ADD COLUMN follow_up boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT form_one_each CHECK (NOT one_each OR respondents = 'signed_in');
GRANT INSERT (response_limit, one_each, closed_message, send_receipt, follow_up),
      UPDATE (response_limit, one_each, closed_message, send_receipt, follow_up)
   ON forms.form TO app_api;

-- archived_at takes the database's time, and is that time until the form is
-- brought back.
CREATE OR REPLACE FUNCTION forms.set_archived_at()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.archived_at IS NOT NULL THEN
    NEW.archived_at := COALESCE(OLD.archived_at, pg_catalog.now());
  END IF;
  RETURN NEW;
END
$function$;

-- Places and one response each, held here so that both ways in, the portal
-- and forms.submit_public_response, meet the same rule. The lock is the
-- form's own and lasts the transaction, so the last place goes to one
-- response; each statement after it sees what the last holder committed. A
-- response marked as spam gives its place back. The person is read only for
-- a form that asks for one response each, which an anonymous response never
-- answers, so the submit function's owner needs no right to it.
CREATE FUNCTION forms.keep_places()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  places integer;
  once boolean;
BEGIN
  IF NEW.status <> 'submitted' OR (TG_OP = 'UPDATE' AND OLD.status = 'submitted') THEN
    RETURN NEW;
  END IF;
  SELECT f.response_limit, f.one_each INTO places, once
    FROM forms.form f WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.form_id;
  IF places IS NULL AND NOT COALESCE(once, false) THEN
    RETURN NEW;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('forms.places:' || NEW.form_id::text, 0));
  IF once THEN
    PERFORM FROM forms.response r
      WHERE r.tenant_id = NEW.tenant_id AND r.form_id = NEW.form_id AND r.status = 'submitted'
        AND r.spam_reason IS NULL AND r.id <> NEW.id
        AND r.respondent_person_id = NEW.respondent_person_id;
    IF FOUND THEN
      RAISE EXCEPTION 'This person has already answered this form.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'response_one_each';
    END IF;
  END IF;
  IF places IS NOT NULL AND places <= (
       SELECT count(*) FROM forms.response r
        WHERE r.tenant_id = NEW.tenant_id AND r.form_id = NEW.form_id
          AND r.status = 'submitted' AND r.spam_reason IS NULL) THEN
    RAISE EXCEPTION 'This form has all the responses it takes.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'response_places';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_places BEFORE INSERT OR UPDATE OF status ON forms.response
  FOR EACH ROW EXECUTE FUNCTION forms.keep_places();

-- How far staff have got with a response, and who has it. The database sets
-- the time of the last change. Nothing about the answers changes with it.
ALTER TABLE forms.response
  ADD COLUMN follow_up text NOT NULL DEFAULT 'new'
    CONSTRAINT response_follow_up CHECK (follow_up IN ('new', 'in_hand', 'done')),
  ADD COLUMN assigned_to uuid,
  ADD COLUMN followed_up_at timestamptz,
  ADD COLUMN followed_up_by uuid,
  ADD CONSTRAINT response_followed_up CHECK (
    (followed_up_at IS NULL) = (followed_up_by IS NULL)
    AND (status = 'submitted' OR (followed_up_at IS NULL AND follow_up = 'new'
                                  AND assigned_to IS NULL))),
  ADD FOREIGN KEY (tenant_id, assigned_to)
    REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  ADD FOREIGN KEY (tenant_id, followed_up_by)
    REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX response_to_follow_up ON forms.response (tenant_id, form_id, follow_up)
  WHERE status = 'submitted' AND spam_reason IS NULL AND follow_up <> 'done';
CREATE INDEX response_assigned ON forms.response (tenant_id, assigned_to)
  WHERE assigned_to IS NOT NULL;
GRANT UPDATE (follow_up, assigned_to, followed_up_by) ON forms.response TO app_api;

CREATE FUNCTION forms.keep_follow_up()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.follow_up, NEW.assigned_to) IS DISTINCT FROM (OLD.follow_up, OLD.assigned_to) THEN
    NEW.followed_up_at := pg_catalog.now();
  ELSE
    NEW.followed_up_at := OLD.followed_up_at;
    NEW.followed_up_by := OLD.followed_up_by;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_follow_up
  BEFORE UPDATE OF follow_up, assigned_to, followed_up_by ON forms.response
  FOR EACH ROW EXECUTE FUNCTION forms.keep_follow_up();

-- What staff wrote about a response: added, never changed. It is not an
-- app.note (0052), which is kept while the tenant is a customer and which
-- nothing deletes: a response is kept for months. It may name the
-- person who answered, so it is kept no longer than the response, and
-- forms.erase_subject removes it with that person's answers.
CREATE TABLE forms.response_note (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  response_id uuid NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000)
    CONSTRAINT response_note_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  author_id uuid NOT NULL,
  retain_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, response_id) REFERENCES forms.response (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, author_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX response_note_response ON forms.response_note (tenant_id, response_id, created_at);
SELECT app.enable_tenant_rls('forms.response_note');
SELECT app.deny_command('forms.response_note', 'UPDATE');
SELECT app.deny_command('forms.response_note', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON forms.response_note
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- The end date is the response's, read under the caller's row-level
-- security. A draft has none, so a note about one, or about a response the
-- caller cannot see, is refused as a note without an end date. None is added
-- about an erased person.
CREATE FUNCTION forms.prepare_note()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  respondent uuid;
BEGIN
  SELECT r.retain_until, r.respondent_person_id INTO NEW.retain_until, respondent
    FROM forms.response r
   WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.response_id AND r.status = 'submitted';
  IF respondent IS NOT NULL AND party.is_erased(NEW.tenant_id, respondent) THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER prepare_note BEFORE INSERT OR UPDATE OF response_id, body ON forms.response_note
  FOR EACH ROW EXECUTE FUNCTION forms.prepare_note();
GRANT SELECT, INSERT (tenant_id, response_id, body, author_id) ON forms.response_note TO app_api;
-- For subject access.
GRANT SELECT (tenant_id, id, response_id, body, author_id, retain_until, created_at)
   ON forms.response_note TO app_worker;
GRANT SELECT (follow_up, assigned_to, followed_up_at, followed_up_by)
   ON forms.response TO app_worker;

-- A member who asked to hear about a form's new responses: within minutes,
-- or in one email each morning. told_until is how far they have been told.
CREATE TABLE forms.form_watcher (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  how_often text NOT NULL CHECK (how_often IN ('soon', 'daily')),
  told_until timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT form_watcher_once UNIQUE (tenant_id, form_id, membership_id),
  FOREIGN KEY (tenant_id, form_id) REFERENCES forms.form (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX form_watcher_member ON forms.form_watcher (tenant_id, membership_id);
SELECT app.enable_tenant_rls('forms.form_watcher');
CREATE TRIGGER set_created_at BEFORE INSERT ON forms.form_watcher
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON forms.form_watcher
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE, INSERT (tenant_id, form_id, membership_id, how_often), UPDATE (how_often)
   ON forms.form_watcher TO app_api;
GRANT SELECT (tenant_id, id, form_id, membership_id, how_often, told_until), UPDATE (told_until)
   ON forms.form_watcher TO app_worker;
GRANT SELECT (tenant_id, id, title, archived_at, confirmation_message) ON forms.form TO app_worker;

-- The way in for anonymous responses, as migration 0079 wrote it, but it
-- tells someone who had the form open that it has closed or filled up. The
-- form is no secret to them: they were sent its address, whose id nobody can
-- guess, and it opened. Its owner now reads which responses count towards the
-- places, signed-in ones among them, and still nothing about who sent one.
GRANT SELECT (response_limit, one_each) ON forms.form TO owner_forms_submit_public_response;
GRANT SELECT (spam_reason) ON forms.response TO owner_forms_submit_public_response;
ALTER POLICY submit_public_response_select ON forms.response
  USING (status = 'submitted');
GRANT CREATE ON SCHEMA forms TO owner_forms_submit_public_response;
SET LOCAL ROLE owner_forms_submit_public_response;

CREATE OR REPLACE FUNCTION forms.submit_public_response(
  slug text, form_id uuid, form_version_id uuid, answers jsonb, token_hash bytea,
  key_hash bytea, request_hash bytea, proof_hash bytea, request_id uuid,
  OUT response_id uuid, OUT code text)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  submit_tenant uuid;
  earlier record;
  refused text;
  closed boolean;
BEGIN
  SELECT t.id INTO submit_tenant
    FROM app.tenant t WHERE t.slug = submit_public_response.slug AND t.status = 'active';
  PERFORM FROM app.tenant_module m
   WHERE m.tenant_id = submit_tenant AND m.module = 'forms' AND m.enabled;
  IF NOT FOUND THEN
    code := 'not_found';
    RETURN;
  END IF;
  SELECT f.closes_at <= pg_catalog.now() INTO closed
    FROM forms.form f
   WHERE f.tenant_id = submit_tenant AND f.id = submit_public_response.form_id
     AND f.respondents IN ('anonymous', 'both') AND f.archived_at IS NULL
     AND (f.opens_at IS NULL OR f.opens_at <= pg_catalog.now())
     AND (SELECT v.respondents FROM forms.form_version v
           WHERE v.tenant_id = f.tenant_id AND v.form_id = f.id AND v.status = 'published'
           ORDER BY v.version DESC LIMIT 1) IN ('anonymous', 'both');
  IF NOT FOUND THEN
    code := 'not_found';
    RETURN;
  END IF;
  IF closed THEN
    code := 'closed';
    RETURN;
  END IF;
  PERFORM FROM forms.form_version v
   WHERE v.tenant_id = submit_tenant AND v.form_id = submit_public_response.form_id
     AND v.id = submit_public_response.form_version_id AND v.status = 'published'
     AND v.respondents IN ('anonymous', 'both');
  IF NOT FOUND THEN
    code := 'form_changed';
    RETURN;
  END IF;

  -- A second pass reads the response whose key the first pass's insert met,
  -- or the one that took the last place if the same request sent it.
  FOR attempt IN 1..2 LOOP
    SELECT r.id, r.request_hash INTO earlier
      FROM forms.response r
     WHERE r.tenant_id = submit_tenant AND r.form_id = submit_public_response.form_id
       AND r.idempotency_key_hash = submit_public_response.key_hash;
    IF FOUND THEN
      IF earlier.request_hash = submit_public_response.request_hash THEN
        response_id := earlier.id;
      ELSE
        code := 'key_reused';
      END IF;
      RETURN;
    END IF;
    BEGIN
      INSERT INTO forms.response (tenant_id, form_id, form_version_id, route, status, answers,
                                  idempotency_key_hash, request_hash, proof_hash)
      VALUES (submit_tenant, submit_public_response.form_id,
              submit_public_response.form_version_id, 'anonymous', 'submitted',
              submit_public_response.answers, submit_public_response.key_hash,
              submit_public_response.request_hash, submit_public_response.proof_hash)
      RETURNING id INTO response_id;
      INSERT INTO forms.respondent_token (tenant_id, response_id, token_hash)
      VALUES (submit_tenant, submit_public_response.response_id,
              submit_public_response.token_hash);
      INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type,
                                   entity_id, changes)
      VALUES (submit_tenant, submit_public_response.request_id, 'system',
              'forms.response.submitted', 'forms.response', submit_public_response.response_id,
              pg_catalog.jsonb_build_object(
                'forms.response.form_id',
                pg_catalog.jsonb_build_object('after', submit_public_response.form_id),
                'forms.response.form_version_id',
                pg_catalog.jsonb_build_object('after', submit_public_response.form_version_id)));
      RETURN;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS refused = CONSTRAINT_NAME;
      response_id := NULL;
      IF refused <> 'response_key_once' THEN
        code := CASE refused WHEN 'response_proof_once' THEN 'proof_used' ELSE 'key_reused' END;
        RETURN;
      END IF;
    WHEN check_violation THEN
      GET STACKED DIAGNOSTICS refused = CONSTRAINT_NAME;
      IF refused <> 'response_places' THEN
        RAISE;
      END IF;
      response_id := NULL;
      IF attempt = 2 THEN
        code := 'full';
        RETURN;
      END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'An idempotency key met a response this transaction cannot see.'
    USING ERRCODE = 'serialization_failure';
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA forms FROM owner_forms_submit_public_response;

-- Reading an anonymous form before it is answered, as migration 0114 wrote
-- it, but a form that has closed or filled up says which, with its title and
-- the funder's words for someone who comes too late, and no question. With a
-- version named, which is how a submission reads it, a full form still
-- answers ok: a repeat of the request that took the last place must get its
-- receipt, and the submission itself refuses the rest. Everything else that
-- was not_found still is.
GRANT SELECT (response_limit, closed_message) ON forms.form TO owner_forms_public_form;
GRANT SELECT (tenant_id, form_id, status, spam_reason) ON forms.response TO owner_forms_public_form;
CREATE POLICY public_form_select ON forms.response FOR SELECT
  TO owner_forms_public_form USING (true);
GRANT CREATE ON SCHEMA forms TO owner_forms_public_form;
SET LOCAL ROLE owner_forms_public_form;

DROP FUNCTION forms.public_form(text, uuid, uuid);

CREATE FUNCTION forms.public_form(
  slug text, form_id uuid, form_version_id uuid,
  OUT code text, OUT form_id uuid, OUT form_version_id uuid, OUT title text,
  OUT description text, OUT confirmation_message text, OUT closed_message text,
  OUT definition jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH known AS (
    SELECT f.tenant_id, f.id, f.title, f.description, f.confirmation_message, f.closed_message,
           CASE WHEN f.closes_at <= pg_catalog.now() THEN 'closed'
                WHEN public_form.form_version_id IS NULL AND f.response_limit IS NOT NULL
                     AND f.response_limit <= (
                       SELECT count(*) FROM forms.response AS r
                        WHERE r.tenant_id = f.tenant_id AND r.form_id = f.id
                          AND r.status = 'submitted' AND r.spam_reason IS NULL)
                THEN 'full' ELSE 'open' END AS state
      FROM app.tenant AS t
      JOIN app.tenant_module AS m ON m.tenant_id = t.id
      JOIN forms.form AS f ON f.tenant_id = t.id
     WHERE t.slug = public_form.slug AND t.status = 'active'
       AND m.module = 'forms' AND m.enabled
       AND f.id = public_form.form_id
       AND f.respondents IN ('anonymous', 'both') AND f.archived_at IS NULL
       AND (f.opens_at IS NULL OR f.opens_at <= pg_catalog.now())
       AND (SELECT v.respondents FROM forms.form_version AS v
             WHERE v.tenant_id = f.tenant_id AND v.form_id = f.id AND v.status = 'published'
             ORDER BY v.version DESC LIMIT 1) IN ('anonymous', 'both')),
  answered AS (
    SELECT v.id AS form_version_id, v.definition
      FROM known AS f
      JOIN forms.form_version AS v ON v.tenant_id = f.tenant_id AND v.form_id = f.id
     WHERE f.state = 'open' AND v.status = 'published' AND v.respondents IN ('anonymous', 'both')
       AND (public_form.form_version_id IS NULL OR v.id = public_form.form_version_id)
     ORDER BY v.version DESC
     LIMIT 1)
  SELECT CASE WHEN f.id IS NULL THEN 'not_found'
              WHEN f.state <> 'open' THEN f.state
              WHEN a.form_version_id IS NULL THEN 'form_changed'
              ELSE 'ok' END,
         CASE WHEN f.state <> 'open' OR a.form_version_id IS NOT NULL THEN f.id END,
         a.form_version_id,
         CASE WHEN f.state <> 'open' OR a.form_version_id IS NOT NULL THEN f.title END,
         CASE WHEN a.form_version_id IS NOT NULL THEN f.description END,
         CASE WHEN a.form_version_id IS NOT NULL THEN f.confirmation_message END,
         CASE WHEN f.state <> 'open' THEN f.closed_message END,
         a.definition
    FROM (SELECT) AS one
    LEFT JOIN known AS f ON true
    LEFT JOIN answered AS a ON true;
END;

REVOKE ALL ON FUNCTION forms.public_form(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forms.public_form(text, uuid, uuid) TO app_api;

RESET ROLE;
REVOKE CREATE ON SCHEMA forms FROM owner_forms_public_form;

-- Erasing a person also removes what staff wrote about their responses.
GRANT SELECT (tenant_id, response_id), DELETE ON forms.response_note TO owner_forms_erase_subject;
GRANT CREATE ON SCHEMA forms TO owner_forms_erase_subject;
SET LOCAL ROLE owner_forms_erase_subject;

CREATE OR REPLACE FUNCTION forms.erase_subject(party_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  responses integer;
  notes integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM party.party p
   WHERE p.tenant_id = erase_tenant AND p.id = erase_subject.party_id AND p.status = 'erased';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A party''s forms data is erased only once the party is erased in this tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  UPDATE forms.response r SET answers = k.answers
    FROM (SELECT s.id,
                 COALESCE((SELECT pg_catalog.jsonb_object_agg(a.key, a.value)
                             FROM pg_catalog.jsonb_each(s.answers) AS a(key, value)
                            WHERE a.key IN (
                              SELECT q.field ->> 'id'
                                FROM pg_catalog.jsonb_path_query(v.definition,
                                       '$.sections[*].fields[*] ? (@.classification == "public" || @.classification == "internal")')
                                     AS q(field))),
                          '{}') AS answers
            FROM forms.response s
            JOIN forms.form_version v ON v.tenant_id = s.tenant_id AND v.id = s.form_version_id
           WHERE s.tenant_id = erase_tenant AND s.respondent_person_id = erase_subject.party_id)
         AS k
   WHERE r.tenant_id = erase_tenant AND r.id = k.id AND r.answers <> k.answers;
  GET DIAGNOSTICS responses = ROW_COUNT;

  DELETE FROM forms.response_note n
   USING forms.response r
   WHERE n.tenant_id = erase_tenant AND r.tenant_id = n.tenant_id AND r.id = n.response_id
     AND r.respondent_person_id = erase_subject.party_id;
  GET DIAGNOSTICS notes = ROW_COUNT;
  RETURN pg_catalog.jsonb_build_object('forms.response', responses, 'forms.response_note', notes);
END
$function$;

RESET ROLE;
REVOKE CREATE ON SCHEMA forms FROM owner_forms_erase_subject;

-- Retention deletes a note a day past its end, then the response. The
-- function is as migration 0447 wrote it, with that target added. A note goes
-- with its response: a legal hold on the respondent keeps both.
GRANT SELECT (tenant_id, id, response_id, retain_until), DELETE
   ON forms.response_note TO owner_app_apply_retention;
CREATE POLICY retention_delete ON forms.response_note AS RESTRICTIVE FOR DELETE
  TO owner_app_apply_retention
  USING (retain_until < now() - interval '1 day');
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

-- The scan looks for watchers with something to hear every quarter of an
-- hour, and sends one job for each. A send counts what is new, emails it and
-- moves told_until in one transaction, so a mail server that was down is
-- tried again. A receipt's job names the response.
SELECT pgboss.create_queue('forms.notice_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('forms.notice_fan_out',
  '{"policy": "standard", "deadLetter": "forms.notice_fan_out.dead"}');
SELECT pgboss.create_queue('forms.notice_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('forms.notice_scan',
  '{"policy": "standard", "deadLetter": "forms.notice_scan.dead"}');
SELECT pgboss.create_queue('forms.notice_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('forms.notice_send',
  '{"policy": "exclusive", "deadLetter": "forms.notice_send.dead"}');
SELECT pgboss.create_queue('forms.receipt_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('forms.receipt_send',
  '{"policy": "exclusive", "deadLetter": "forms.receipt_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('forms.notice_fan_out.dead', 'platform'), ('forms.notice_fan_out', 'platform'),
         ('forms.notice_scan.dead', 'tenant'), ('forms.notice_scan', 'tenant'),
         ('forms.notice_send.dead', 'tenant'), ('forms.notice_send', 'tenant'),
         ('forms.receipt_send.dead', 'tenant'), ('forms.receipt_send', 'tenant');
