-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0360, down: no mailing tries its failed emails again. How often
-- each was tried again is lost with the columns; the outcomes stay.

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

CREATE OR REPLACE FUNCTION engage.check_delivery_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.mailing_id IS DISTINCT FROM OLD.mailing_id THEN
    RAISE EXCEPTION 'A delivery stays with its mailing.' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.state, NEW.code) IS DISTINCT FROM (OLD.state, OLD.code) THEN
    IF OLD.state <> 'pending' THEN
      RAISE EXCEPTION 'A delivery''s outcome is recorded once.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    NEW.attempted_at := pg_catalog.now();
  ELSE
    NEW.attempted_at := OLD.attempted_at;
  END IF;
  RETURN NEW;
END
$function$;

REVOKE UPDATE (retries) ON engage.delivery FROM app_api;
REVOKE UPDATE (retries) ON engage.mailing FROM app_api;
ALTER TABLE engage.delivery DROP COLUMN retries;
ALTER TABLE engage.mailing DROP COLUMN retries;
