-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0464, down: a form takes no waiting list. It refuses, before it
-- changes anything, while a response is waiting or was given up: without its
-- place, it would count as somebody who is coming. It also stops while an email
-- about a place is queued; stop the worker first.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('forms.place_send', 'forms.place_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The place queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DO $refuse$
BEGIN
  ALTER TABLE forms.response ADD CONSTRAINT rollback_empty CHECK (place = 'held');
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0464 cannot be rolled back while a response is on a waiting list or its place was given up.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;
ALTER TABLE forms.response DROP CONSTRAINT rollback_empty;

DELETE FROM app.job_queue WHERE name IN ('forms.place_send', 'forms.place_send.dead');
SELECT pgboss.delete_queue('forms.place_send');
SELECT pgboss.delete_queue('forms.place_send.dead');

-- The two functions as migration 0458 made them.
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

RESET ROLE;
REVOKE CREATE ON SCHEMA forms FROM owner_forms_public_form;

DROP TRIGGER keep_places ON forms.response;
CREATE OR REPLACE FUNCTION forms.keep_places()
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

ALTER TABLE forms.response DROP COLUMN place;
ALTER TABLE forms.form DROP CONSTRAINT form_waiting_list, DROP COLUMN waiting_list;
