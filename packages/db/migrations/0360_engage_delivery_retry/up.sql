-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0360: a second try for a mailing's failed emails. A delivery
-- that failed (the mail server was down, refused the login, timed out) can
-- go back to waiting once a member asks the mailing to try its failed ones
-- again. The mailing moves from sent back to sending for the worker to pick
-- them up, as many as three times, and each delivery counts how often it was
-- tried again. Nothing else about a sent mailing changes, a delivery that was
-- sent or left out never goes back, and the consent check runs again for
-- each person at the moment of sending (ADR 0033).

ALTER TABLE engage.mailing ADD COLUMN retries smallint NOT NULL DEFAULT 0
  CONSTRAINT mailing_retries CHECK (retries BETWEEN 0 AND 3);
ALTER TABLE engage.delivery ADD COLUMN retries smallint NOT NULL DEFAULT 0
  CONSTRAINT delivery_retries CHECK (retries BETWEEN 0 AND 3);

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
  -- A try again moves a sent mailing back to sending and counts it; nothing else does either.
  IF (NEW.retries IS DISTINCT FROM OLD.retries)
     <> (OLD.state = 'sent' AND NEW.state = 'sending') THEN
    RAISE EXCEPTION 'Only trying a sent mailing''s failed emails again sends it again.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.retries IS DISTINCT FROM OLD.retries AND NEW.retries <> OLD.retries + 1 THEN
    RAISE EXCEPTION 'A mailing is tried again one time at once.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state THEN
    IF NOT ((OLD.state = 'draft' AND NEW.state = 'queued')
            OR (OLD.state = 'queued' AND NEW.state IN ('sending', 'sent', 'cancelled'))
            OR (OLD.state = 'sending' AND NEW.state IN ('sent', 'cancelled'))
            OR (OLD.state = 'sent' AND NEW.state = 'sending')) THEN
      RAISE EXCEPTION 'A mailing cannot move from % to %.', OLD.state, NEW.state
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NEW.state = 'queued' THEN
      NEW.queued_at := pg_catalog.now();
    ELSE
      NEW.queued_at := OLD.queued_at;
    END IF;
    IF NEW.state IN ('sent', 'cancelled') THEN
      NEW.completed_at := pg_catalog.now();
    ELSE
      NEW.completed_at := NULL;
    END IF;
  ELSE
    NEW.queued_at := OLD.queued_at;
    NEW.completed_at := OLD.completed_at;
  END IF;
  RETURN NEW;
END
$function$;

-- An outcome is recorded once, except that a failed delivery goes back to
-- waiting when its mailing is tried again: it then counts the try and loses
-- its code and time, which the next attempt records afresh.
CREATE OR REPLACE FUNCTION engage.check_delivery_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  mailing_state text;
BEGIN
  IF NEW.mailing_id IS DISTINCT FROM OLD.mailing_id THEN
    RAISE EXCEPTION 'A delivery stays with its mailing.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.retries IS DISTINCT FROM OLD.retries THEN
    IF NOT (OLD.state = 'failed' AND NEW.state = 'pending' AND NEW.code IS NULL
            AND NEW.retries = OLD.retries + 1) THEN
      RAISE EXCEPTION 'Only a failed delivery is tried again, one time at once.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    SELECT m.state INTO mailing_state
      FROM engage.mailing m
     WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.mailing_id
       FOR SHARE;
    IF mailing_state IS DISTINCT FROM 'sending' THEN
      RAISE EXCEPTION 'A delivery is tried again only while its mailing sends again.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    NEW.attempted_at := NULL;
    RETURN NEW;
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

GRANT UPDATE (retries) ON engage.mailing TO app_api;
GRANT UPDATE (retries) ON engage.delivery TO app_api;
