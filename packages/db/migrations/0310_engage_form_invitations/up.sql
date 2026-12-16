-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0310 (issue 187): a mailing can ask the people it reaches to
-- answer a form. `form_id` names a form of the same funder that takes
-- signed-in answers; the API checks that before it stores one, as it does
-- for a list or segment, so there is no key across modules here. Each email
-- then ends with a link to the form, a send leaves out anyone who has
-- already answered it, and the mailing's page counts who answered. Like
-- every other part of a mailing, it never changes once the mailing leaves
-- draft.

ALTER TABLE engage.mailing ADD COLUMN form_id uuid;
GRANT INSERT (form_id), UPDATE (form_id) ON engage.mailing TO app_api;

CREATE OR REPLACE FUNCTION engage.check_mailing_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.state <> 'draft' AND (
       (NEW.name, NEW.subject, NEW.body, NEW.audience_kind, NEW.audience_id, NEW.purpose,
        NEW.queued_by, NEW.send_after, NEW.form_id)
       IS DISTINCT FROM
       (OLD.name, OLD.subject, OLD.body, OLD.audience_kind, OLD.audience_id, OLD.purpose,
        OLD.queued_by, OLD.send_after, OLD.form_id)) THEN
    RAISE EXCEPTION 'A mailing that has left draft never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state THEN
    IF NOT ((OLD.state = 'draft' AND NEW.state = 'queued')
            OR (OLD.state = 'queued' AND NEW.state IN ('sending', 'sent', 'cancelled'))
            OR (OLD.state = 'sending' AND NEW.state IN ('sent', 'cancelled'))) THEN
      RAISE EXCEPTION 'A mailing cannot move from % to %.', OLD.state, NEW.state
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NEW.state = 'queued' THEN
      NEW.queued_at := pg_catalog.now();
    END IF;
    IF NEW.state IN ('sent', 'cancelled') THEN
      NEW.completed_at := pg_catalog.now();
    END IF;
  ELSE
    NEW.queued_at := OLD.queued_at;
    NEW.completed_at := OLD.completed_at;
  END IF;
  RETURN NEW;
END
$function$;
