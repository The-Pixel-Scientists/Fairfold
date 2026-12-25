-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0464, up: a waiting list for a form with a limited number of
-- places. Until now a full form turned people away, and staff marked a
-- response as spam to free a place somebody had given up.
--
-- A form gains waiting_list, for forms with places that people sign in to
-- answer, because nobody else can be told that a place has come free.
--
-- A response gains its place:
--   held      it takes one of the form's places, as every response did
--   waiting   it came once they were taken, and takes none
--   given_up  whoever sent it is not coming, and it takes none
-- The database alone decides who waits, in the order they came. Somebody new
-- waits too while anybody else does, so a place that comes free goes to
-- whoever staff give it to and not to the next person to open the form.

ALTER TABLE forms.form
  ADD COLUMN waiting_list boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT form_waiting_list CHECK (
    NOT waiting_list OR (response_limit IS NOT NULL AND respondents = 'signed_in'));
GRANT INSERT (waiting_list), UPDATE (waiting_list) ON forms.form TO app_api;

ALTER TABLE forms.response
  ADD COLUMN place text NOT NULL DEFAULT 'held'
    CONSTRAINT response_place CHECK (place IN ('held', 'waiting', 'given_up')),
  ADD CONSTRAINT response_place_sent CHECK (status = 'submitted' OR place = 'held');
CREATE INDEX response_waiting ON forms.response (tenant_id, form_id, submitted_at)
  WHERE place = 'waiting';
GRANT UPDATE (place) ON forms.response TO app_api;
GRANT SELECT (place) ON forms.response
  TO app_worker, owner_forms_submit_public_response, owner_forms_public_form;
GRANT SELECT (waiting_list) ON forms.form TO owner_forms_submit_public_response;

-- As migration 0458 wrote it, with the waiting list. Someone who gave up
-- their place may answer a form again that takes one response from each
-- person. A place is given only while there is one to give.
CREATE OR REPLACE FUNCTION forms.keep_places()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  sent boolean;
  places integer;
  once boolean;
  waits boolean;
  taken bigint;
  ahead boolean;
BEGIN
  sent := NEW.status = 'submitted' AND (TG_OP = 'INSERT' OR OLD.status <> 'submitted');
  IF sent THEN
    NEW.place := 'held';
  ELSIF TG_OP = 'INSERT' OR NEW.place = OLD.place OR NEW.place = 'given_up' THEN
    RETURN NEW;
  ELSIF NEW.place = 'waiting' THEN
    RAISE EXCEPTION 'A response joins the waiting list only when it is sent.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'response_waits_once';
  END IF;
  SELECT f.response_limit, f.one_each, f.waiting_list INTO places, once, waits
    FROM forms.form f WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.form_id;
  IF places IS NULL AND NOT COALESCE(once, false) THEN
    RETURN NEW;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('forms.places:' || NEW.form_id::text, 0));
  -- Whoever gave up their place may have answered again since.
  IF once THEN
    PERFORM FROM forms.response r
      WHERE r.tenant_id = NEW.tenant_id AND r.form_id = NEW.form_id AND r.status = 'submitted'
        AND r.spam_reason IS NULL AND r.place <> 'given_up' AND r.id <> NEW.id
        AND r.respondent_person_id = NEW.respondent_person_id;
    IF FOUND THEN
      RAISE EXCEPTION 'This person has already answered this form.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'response_one_each';
    END IF;
  END IF;
  IF places IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT count(*) FILTER (WHERE r.place = 'held'),
         COALESCE(pg_catalog.bool_or(r.place = 'waiting'), false)
    INTO taken, ahead
    FROM forms.response r
   WHERE r.tenant_id = NEW.tenant_id AND r.form_id = NEW.form_id
     AND r.status = 'submitted' AND r.spam_reason IS NULL AND r.id <> NEW.id;
  IF sent AND waits AND (ahead OR places <= taken) THEN
    NEW.place := 'waiting';
  ELSIF places <= taken THEN
    RAISE EXCEPTION 'This form has all the responses it takes.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'response_places';
  END IF;
  RETURN NEW;
END
$function$;
DROP TRIGGER keep_places ON forms.response;
CREATE TRIGGER keep_places BEFORE INSERT OR UPDATE OF status, place ON forms.response
  FOR EACH ROW EXECUTE FUNCTION forms.keep_places();

-- As migration 0458 wrote it, but a place somebody gave up is free.
GRANT CREATE ON SCHEMA forms TO owner_forms_public_form;
SET LOCAL ROLE owner_forms_public_form;

CREATE OR REPLACE FUNCTION forms.public_form(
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
                          AND r.status = 'submitted' AND r.spam_reason IS NULL
                          AND r.place = 'held')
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

RESET ROLE;
REVOKE CREATE ON SCHEMA forms FROM owner_forms_public_form;

-- The email to somebody who is given a place names the response.
SELECT pgboss.create_queue('forms.place_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('forms.place_send',
  '{"policy": "exclusive", "deadLetter": "forms.place_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('forms.place_send.dead', 'tenant'), ('forms.place_send', 'tenant');
