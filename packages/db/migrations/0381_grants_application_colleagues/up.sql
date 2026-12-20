-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0381, up: colleagues on an application, handing an application
-- over, and a grantee asking for a variation from the portal (#242).
--
-- An application belonged to the one person who started it. Now that
-- person, its applicant, may invite colleagues at the organisation to work
-- on it with their own sign-ins:
--
-- - grants.application_colleague keeps each invitation: the address it went
--   to, whether the colleague may also submit and accept for the
--   organisation, and, once they accept, the person who did. An invitation
--   is accepted, declined, taken back or ended; a row is never deleted, so
--   who worked on an application, and when, stays known. The address is
--   kept only while the invitation waits: accepting or ending it clears the
--   address, since from then on the person names who it was.
-- - grants.application_handover keeps a colleague's ask to take an
--   application over, which staff approve or decline. Staff may also move an
--   application to a colleague straight away; either way the applicant
--   changes alone, as migration 0116 allows, and the last applicant stays
--   on as a colleague who may submit. One ask waits at a time.
-- - grants.variation_request keeps a grantee's ask to change an agreed
--   grant: what kind of change, the date or amount they propose, and the
--   staff answer. Their words, and the staff reply, are messages on the
--   application's thread (app.message), so erasing the applicant clears
--   them with the rest of the thread and nothing here holds a person's
--   words. Staff turn an accepted ask into a variation of the award, which
--   goes through the approval that already exists (ADR 0038).
--
-- An applicant's message may now come from a colleague as well as from the
-- applicant: app.check_applicant_message() is widened to match.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert. Rows are never deleted.

CREATE TABLE grants.application_colleague (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  email text
    CONSTRAINT application_colleague_email CHECK (
      email IS NULL OR (char_length(email) BETWEEN 3 AND 254 AND email = lower(email)
                        AND email ~ '^[^@\s]+@[^@\s]+$')),
  may_submit boolean NOT NULL DEFAULT false,
  person_id uuid,
  invited_by uuid NOT NULL,
  invited_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  ending text CHECK (ending IN ('declined', 'withdrawn', 'removed', 'left', 'took_over')),
  ended_at timestamptz,
  ended_by uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, application_id, id),
  -- Waiting: an address and no person. Accepted: a person and no address.
  -- Ended: no address, and a person only if they had accepted. Declined and
  -- withdrawn (taken back) end a waiting invitation; left and removed end a
  -- colleague's place, and removed may also end a waiting one. took_over
  -- ends the place of a colleague who became the applicant.
  -- A last applicant who stays on is added accepted, with no address.
  CONSTRAINT application_colleague_state CHECK (
    (ending IS NULL) = (ended_at IS NULL)
    AND (ended_by IS NULL OR ended_at IS NOT NULL)
    AND (accepted_at IS NULL) = (person_id IS NULL)
    AND CASE
      WHEN ending IS NOT NULL THEN email IS NULL
      WHEN accepted_at IS NOT NULL THEN email IS NULL
      ELSE email IS NOT NULL
    END
    AND (ending IS DISTINCT FROM 'declined' OR accepted_at IS NULL)
    AND (ending IS DISTINCT FROM 'withdrawn' OR accepted_at IS NULL)
    AND (ending IS DISTINCT FROM 'left' OR accepted_at IS NOT NULL)
    AND (ending IS DISTINCT FROM 'took_over' OR accepted_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, invited_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, ended_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
-- One waiting invitation per address, and one place per person, on an application.
CREATE UNIQUE INDEX application_colleague_waiting ON grants.application_colleague
  (tenant_id, application_id, email) WHERE ending IS NULL AND email IS NOT NULL;
CREATE UNIQUE INDEX application_colleague_person ON grants.application_colleague
  (tenant_id, application_id, person_id) WHERE ending IS NULL AND person_id IS NOT NULL;
-- The invitations waiting for an address, and the applications a person works on.
CREATE INDEX application_colleague_email_lookup ON grants.application_colleague
  (tenant_id, email) WHERE ending IS NULL AND email IS NOT NULL;
CREATE INDEX application_colleague_person_lookup ON grants.application_colleague
  (tenant_id, person_id) WHERE person_id IS NOT NULL;
CREATE INDEX application_colleague_invited_by ON grants.application_colleague
  (tenant_id, invited_by);
CREATE INDEX application_colleague_ended_by ON grants.application_colleague
  (tenant_id, ended_by) WHERE ended_by IS NOT NULL;
SELECT app.enable_tenant_rls('grants.application_colleague');
SELECT app.deny_command('grants.application_colleague', 'DELETE');

-- Times come from the database. An invitation goes only onto an
-- organisation's application, never an individual's, and never names its own
-- applicant. Once ended it never changes, but for a merge moving its person,
-- and who was invited, by whom and when never changes.
CREATE FUNCTION grants.check_application_colleague()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  organisation uuid;
  applicant uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
      RAISE EXCEPTION 'A colleague is added only in its own tenant.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    NEW.invited_at := pg_catalog.now();
    NEW.ending := NULL;
    NEW.ended_at := NULL;
    NEW.ended_by := NULL;
    -- An invitation waits for an address. A row that names its person is
    -- the last applicant staying on after a handover: accepted as it is made.
    IF NEW.person_id IS NULL THEN
      NEW.accepted_at := NULL;
    ELSE
      NEW.accepted_at := NEW.invited_at;
      NEW.email := NULL;
    END IF;
  ELSE
    -- A party merge moves the person on its own, whatever the row's state
    -- (ADR 0025); grants refuses a merge that would put a person on an
    -- application twice before it gets here.
    IF OLD.person_id IS NOT NULL AND NEW.person_id IS NOT NULL
       AND pg_catalog.to_jsonb(NEW) - 'person_id' = pg_catalog.to_jsonb(OLD) - 'person_id' THEN
      RETURN NEW;
    END IF;
    IF OLD.ending IS NOT NULL THEN
      RAISE EXCEPTION 'An ended invitation never changes.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF (NEW.application_id, NEW.invited_by, NEW.invited_at)
       IS DISTINCT FROM (OLD.application_id, OLD.invited_by, OLD.invited_at) THEN
      RAISE EXCEPTION 'Who was invited, by whom and when never changes.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF OLD.accepted_at IS NOT NULL
       AND NEW.accepted_at IS DISTINCT FROM OLD.accepted_at THEN
      RAISE EXCEPTION 'An accepted invitation stays accepted.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF OLD.accepted_at IS NULL AND NEW.person_id IS NOT NULL THEN
      NEW.accepted_at := pg_catalog.now();
      NEW.email := NULL;
    END IF;
    IF NEW.ending IS NOT NULL THEN
      NEW.ended_at := pg_catalog.now();
      NEW.email := NULL;
    END IF;
  END IF;
  SELECT a.organisation_id, a.applicant_person_id INTO organisation, applicant
    FROM grants.application a
   WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.application_id
   FOR SHARE;
  IF organisation IS NULL THEN
    RAISE EXCEPTION 'Only an organisation''s application has colleagues.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.ending IS NULL AND NEW.person_id IS NOT NULL AND NEW.person_id = applicant
     AND (TG_OP = 'INSERT' OR OLD.person_id IS DISTINCT FROM NEW.person_id) THEN
    RAISE EXCEPTION 'The applicant is not their own colleague.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_application_colleague BEFORE INSERT OR UPDATE
  ON grants.application_colleague
  FOR EACH ROW EXECUTE FUNCTION grants.check_application_colleague();
-- An erased person is never put on an application, nor their place changed
-- (ADR 0027); the address belongs to whoever accepts it.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id, email
  ON grants.application_colleague
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');

GRANT SELECT,
      INSERT (tenant_id, application_id, email, may_submit, person_id, invited_by),
      UPDATE (person_id, may_submit, ending, ended_by)
   ON grants.application_colleague TO app_api;
-- A subject access request, which the worker answers, lists what a person worked on.
GRANT SELECT ON grants.application_colleague TO app_worker;

-- Whether a person works on an application: its applicant, or a colleague
-- who accepted and has not left. Read as the caller, so row-level security
-- keeps it to the tenant.
CREATE FUNCTION grants.works_on_application(tenant uuid, application uuid, person uuid)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT EXISTS (
      SELECT FROM grants.application a
       WHERE a.tenant_id = tenant AND a.id = application AND a.applicant_person_id = person)
    OR EXISTS (
      SELECT FROM grants.application_colleague c
       WHERE c.tenant_id = tenant AND c.application_id = application AND c.person_id = person
         AND c.ending IS NULL)
$function$;
REVOKE ALL ON FUNCTION grants.works_on_application(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grants.works_on_application(uuid, uuid, uuid) TO app_api, app_worker;

-- As migration 0052, but an applicant message may come from a colleague on
-- the application as well as from its applicant.
CREATE OR REPLACE FUNCTION app.check_applicant_message()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM FROM grants.application_message l
    JOIN grants.application a ON a.tenant_id = l.tenant_id AND a.id = l.application_id
   WHERE l.tenant_id = NEW.tenant_id AND l.thread_id = NEW.thread_id
     AND grants.works_on_application(a.tenant_id, a.id, NEW.author_person_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An applicant message must come from someone who works on the application.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;

CREATE TABLE grants.application_handover (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  colleague_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'waiting'
    CHECK (state IN ('waiting', 'approved', 'declined', 'withdrawn', 'moved')),
  requested_by uuid,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  UNIQUE (tenant_id, id),
  -- 'moved' is staff moving the application without an ask, so it is decided as it is made.
  CONSTRAINT application_handover_decided CHECK (
    (state = 'waiting') = (decided_at IS NULL)
    AND (state = 'moved') = (requested_by IS NULL)
    AND (state NOT IN ('approved', 'declined', 'moved') OR decided_by IS NOT NULL)),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, application_id, colleague_id)
    REFERENCES grants.application_colleague (tenant_id, application_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, requested_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE UNIQUE INDEX application_handover_waiting ON grants.application_handover
  (tenant_id, application_id) WHERE state = 'waiting';
CREATE INDEX application_handover_application ON grants.application_handover
  (tenant_id, application_id, requested_at DESC);
CREATE INDEX application_handover_colleague ON grants.application_handover
  (tenant_id, colleague_id);
CREATE INDEX application_handover_requested_by ON grants.application_handover
  (tenant_id, requested_by) WHERE requested_by IS NOT NULL;
CREATE INDEX application_handover_decided_by ON grants.application_handover
  (tenant_id, decided_by) WHERE decided_by IS NOT NULL;
SELECT app.enable_tenant_rls('grants.application_handover');
SELECT app.deny_command('grants.application_handover', 'DELETE');

-- Times come from the database, and once decided a handover never changes.
CREATE FUNCTION grants.check_application_handover()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.requested_at := pg_catalog.now();
    IF NEW.state = 'moved' THEN
      NEW.decided_at := NEW.requested_at;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state <> 'waiting' THEN
    RAISE EXCEPTION 'A decided handover never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (NEW.application_id, NEW.colleague_id, NEW.requested_by, NEW.requested_at)
     IS DISTINCT FROM (OLD.application_id, OLD.colleague_id, OLD.requested_by, OLD.requested_at) THEN
    RAISE EXCEPTION 'A handover''s ask never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.state <> 'waiting' THEN
    NEW.decided_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_application_handover BEFORE INSERT OR UPDATE ON grants.application_handover
  FOR EACH ROW EXECUTE FUNCTION grants.check_application_handover();

GRANT SELECT,
      INSERT (tenant_id, application_id, colleague_id, state, requested_by, decided_by),
      UPDATE (state, decided_by)
   ON grants.application_handover TO app_api;
-- And a handover, by ids, state and times.
GRANT SELECT ON grants.application_handover TO app_worker;

CREATE TABLE grants.variation_request (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('time', 'budget', 'amount', 'other')),
  -- The date the grantee would now finish by, for more time.
  proposed_end_on date,
  -- The award the grantee asks for, in minor units of the award's currency.
  proposed_award_minor bigint
    CHECK (proposed_award_minor IS NULL OR proposed_award_minor BETWEEN 1 AND 100000000000),
  message_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'waiting'
    CHECK (state IN ('waiting', 'accepted', 'declined', 'withdrawn')),
  reply_message_id uuid,
  variation_id uuid,
  decided_by uuid,
  decided_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT variation_request_proposal CHECK (
    (kind = 'time') = (proposed_end_on IS NOT NULL)
    AND (proposed_award_minor IS NULL OR kind = 'amount')),
  CONSTRAINT variation_request_decided CHECK (
    (state = 'waiting') = (decided_at IS NULL)
    AND (state IN ('accepted', 'declined')) = (decided_by IS NOT NULL)
    AND (variation_id IS NULL OR state = 'accepted')),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, message_id) REFERENCES app.message (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, reply_message_id) REFERENCES app.message (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, variation_id) REFERENCES grants.variation (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, requested_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
-- One ask of each kind waits at a time on a grant.
CREATE UNIQUE INDEX variation_request_waiting ON grants.variation_request
  (tenant_id, application_id, kind) WHERE state = 'waiting';
CREATE INDEX variation_request_application ON grants.variation_request
  (tenant_id, application_id, requested_at DESC);
CREATE INDEX variation_request_state ON grants.variation_request
  (tenant_id, state, requested_at DESC);
CREATE INDEX variation_request_requested_by ON grants.variation_request
  (tenant_id, requested_by);
CREATE INDEX variation_request_decided_by ON grants.variation_request
  (tenant_id, decided_by) WHERE decided_by IS NOT NULL;
CREATE INDEX variation_request_variation ON grants.variation_request
  (tenant_id, variation_id) WHERE variation_id IS NOT NULL;
SELECT app.enable_tenant_rls('grants.variation_request');
SELECT app.deny_command('grants.variation_request', 'DELETE');

-- Times come from the database; the ask never changes, and once answered
-- the request never changes either.
CREATE FUNCTION grants.check_variation_request()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
      RAISE EXCEPTION 'A variation request is made only in its own tenant.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    NEW.requested_at := pg_catalog.now();
    PERFORM FROM grants.application a
      WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.application_id AND a.status = 'submitted'
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Only a submitted application''s grant takes a variation request.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state <> 'waiting' THEN
    RAISE EXCEPTION 'An answered variation request never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (NEW.application_id, NEW.kind, NEW.proposed_end_on, NEW.proposed_award_minor,
      NEW.message_id, NEW.requested_by, NEW.requested_at)
     IS DISTINCT FROM
     (OLD.application_id, OLD.kind, OLD.proposed_end_on, OLD.proposed_award_minor,
      OLD.message_id, OLD.requested_by, OLD.requested_at) THEN
    RAISE EXCEPTION 'A variation request''s ask never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.state <> 'waiting' THEN
    NEW.decided_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_variation_request BEFORE INSERT OR UPDATE ON grants.variation_request
  FOR EACH ROW EXECUTE FUNCTION grants.check_variation_request();

GRANT SELECT,
      INSERT (tenant_id, application_id, kind, proposed_end_on, proposed_award_minor, message_id,
              requested_by),
      UPDATE (state, reply_message_id, variation_id, decided_by)
   ON grants.variation_request TO app_api;
-- And a grantee's variation request; its words are on the thread, read with the messages.
GRANT SELECT ON grants.variation_request TO app_worker;
