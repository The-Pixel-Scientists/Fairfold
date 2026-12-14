-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0300, up: sending an application back to the applicant for
-- changes (issue 181).
--
-- Staff could accept, decline or let an applicant withdraw, but not ask for
-- changes. A revision opens a submitted application to its applicant again:
-- it stays submitted and in its stage, its submission time and lateness
-- stand, and while the revision is open its answers and files change as a
-- draft's do. Sending the changes closes the revision; staff can also take
-- the request back. One revision is open at a time.
--
-- The reason goes to the applicant as a message on the application's thread
-- (app.message), and the revision names that message, so erasing the
-- applicant clears the reason with the rest of the thread and nothing here
-- holds a person's words. `changed_fields` collects the stable ids of the
-- questions whose answers changed while it was open (architecture rule 7);
-- the answers themselves stay only on the application.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert. Rows are never deleted.

CREATE TABLE grants.application_revision (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  message_id uuid NOT NULL,
  answers_version_before integer NOT NULL CHECK (answers_version_before >= 1),
  requested_at timestamptz NOT NULL DEFAULT now(),
  requested_by uuid NOT NULL,
  changed_fields text[] NOT NULL DEFAULT '{}'
    CONSTRAINT application_revision_fields CHECK (
      array_ndims(changed_fields) IS DISTINCT FROM 2
      AND cardinality(changed_fields) <= 500
      AND array_to_string(changed_fields, ',') ~ '^(f_[a-z0-9]{1,32}(,f_[a-z0-9]{1,32})*)?$'),
  closing text CHECK (closing IN ('resubmitted', 'cancelled')),
  closed_at timestamptz,
  closed_by uuid,
  answers_version_after integer CHECK (answers_version_after >= 1),
  UNIQUE (tenant_id, id),
  CONSTRAINT application_revision_closed CHECK (
    (closing IS NULL) = (closed_at IS NULL)
    AND (closing IS NULL) = (closed_by IS NULL)
    AND (closing IS NULL) = (answers_version_after IS NULL)
    AND (closed_at IS NULL OR closed_at >= requested_at)),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, message_id) REFERENCES app.message (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, requested_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, closed_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE UNIQUE INDEX application_revision_open_once ON grants.application_revision
  (tenant_id, application_id) WHERE closing IS NULL;
CREATE INDEX application_revision_application ON grants.application_revision
  (tenant_id, application_id, requested_at DESC);
SELECT app.enable_tenant_rls('grants.application_revision');
SELECT app.deny_command('grants.application_revision', 'DELETE');

-- Times come from the database, and once closed a revision never changes.
CREATE FUNCTION grants.check_application_revision()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.requested_at := pg_catalog.now();
    RETURN NEW;
  END IF;
  IF OLD.closing IS NOT NULL THEN
    RAISE EXCEPTION 'A closed revision never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (NEW.application_id, NEW.message_id, NEW.answers_version_before, NEW.requested_at,
      NEW.requested_by)
     IS DISTINCT FROM
     (OLD.application_id, OLD.message_id, OLD.answers_version_before, OLD.requested_at,
      OLD.requested_by) THEN
    RAISE EXCEPTION 'A revision''s request never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.closing IS NOT NULL THEN
    NEW.closed_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_application_revision BEFORE INSERT OR UPDATE ON grants.application_revision
  FOR EACH ROW EXECUTE FUNCTION grants.check_application_revision();

-- After row-level security has passed the row: its application is submitted.
CREATE FUNCTION grants.check_application_revision_opens()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM FROM grants.application a
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.application_id AND a.status = 'submitted'
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a submitted application can be sent back for changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER check_application_revision_opens AFTER INSERT ON grants.application_revision
  FOR EACH ROW EXECUTE FUNCTION grants.check_application_revision_opens();

GRANT SELECT,
      INSERT (tenant_id, application_id, message_id, answers_version_before, requested_by),
      UPDATE (changed_fields, closing, closed_by, answers_version_after)
   ON grants.application_revision TO app_api;
-- A subject access request, which the worker answers, includes the dates.
GRANT SELECT ON grants.application_revision TO app_worker;

-- Whether a submitted application is open to its applicant for changes.
-- Read as the caller, so row-level security keeps it to the tenant.
CREATE FUNCTION grants.application_in_revision(tenant uuid, application uuid)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT FROM grants.application_revision r
     WHERE r.tenant_id = tenant AND r.application_id = application AND r.closing IS NULL)
$function$;
REVOKE ALL ON FUNCTION grants.application_in_revision(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grants.application_in_revision(uuid, uuid)
  TO app_api, app_worker;

-- As migration 0116, but a submitted application with an open revision
-- takes new answers, as a draft does. Its status, stage, submission time
-- and lateness still never change that way.
CREATE OR REPLACE FUNCTION grants.check_application_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF current_user = 'owner_grants_clear_answer_fields' THEN
    RETURN NEW;
  END IF;
  IF (NEW.applicant_person_id, NEW.organisation_id)
     IS DISTINCT FROM (OLD.applicant_person_id, OLD.organisation_id) THEN
    IF pg_catalog.to_jsonb(NEW) - ARRAY['applicant_person_id', 'organisation_id']
       IS DISTINCT FROM
       pg_catalog.to_jsonb(OLD) - ARRAY['applicant_person_id', 'organisation_id'] THEN
      RAISE EXCEPTION 'An application''s applicant and organisation move only on their own.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.answers IS DISTINCT FROM OLD.answers
     AND party.is_erased(NEW.tenant_id, NEW.applicant_person_id) THEN
    RAISE EXCEPTION 'An erased applicant''s answers never change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status = 'withdrawn' THEN
    RAISE EXCEPTION 'A withdrawn application never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status <> 'draft' AND NEW.status = 'draft' THEN
    RAISE EXCEPTION 'A submitted application cannot go back to draft.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'withdrawn' THEN
    RAISE EXCEPTION 'Only a submitted application can be withdrawn.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status <> 'draft'
     AND (NEW.submitted_at, NEW.submitted_late) IS DISTINCT FROM (OLD.submitted_at, OLD.submitted_late) THEN
    RAISE EXCEPTION 'The answers and submission of a submitted application never change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status <> 'draft'
     AND (NEW.answers, NEW.answers_version) IS DISTINCT FROM (OLD.answers, OLD.answers_version)
     AND NOT (OLD.status = 'submitted' AND NEW.status = 'submitted'
              AND grants.application_in_revision(NEW.tenant_id, NEW.id)) THEN
    RAISE EXCEPTION 'The answers and submission of a submitted application never change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'submitted' THEN
    NEW.submitted_at := pg_catalog.now();
  END IF;
  IF OLD.status = 'submitted' AND NEW.status = 'withdrawn' THEN
    NEW.withdrawn_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

-- As migration 0041, but files are added to or removed from a submitted
-- application while it is open for changes, too.
CREATE OR REPLACE FUNCTION grants.check_application_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  link grants.application_file;
BEGIN
  IF TG_OP = 'DELETE' THEN
    link := OLD;
  ELSE
    link := NEW;
  END IF;
  PERFORM FROM grants.application a
    WHERE a.tenant_id = link.tenant_id AND a.id = link.application_id
      AND (a.status = 'draft'
           OR (a.status = 'submitted'
               AND grants.application_in_revision(a.tenant_id, a.id)))
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Files are added to or removed from a draft application only.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM app.link_file(link.file_id);
  ELSE
    PERFORM app.release_file(link.file_id);
  END IF;
  RETURN NULL;
END
$function$;
