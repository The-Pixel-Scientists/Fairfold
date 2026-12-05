-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0117, up: app_api may re-point the party keys of forms and
-- privacy in a merge (B17-03, ADR 0025): a signed-in response's respondent
-- and a rights request's subject. Each gets a column grant, as crm's did
-- (0063): row-level security keeps every write to the transaction's tenant,
-- and each key's composite foreign key refuses a person of another tenant.
-- A response kept its respondent (0079); a signed-in one's now moves to
-- another person only on its own, so a move never changes an answer, status
-- or time. It is still never cleared, and an anonymous response never gains
-- one.

-- Otherwise as migration 0079.
CREATE OR REPLACE FUNCTION forms.keep_response()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  months integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.route = 'signed_in' AND NEW.respondent_person_id IS NOT NULL
       AND NEW.respondent_person_id IS DISTINCT FROM OLD.respondent_person_id THEN
      IF pg_catalog.to_jsonb(NEW) - 'respondent_person_id'
         IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'respondent_person_id' THEN
        RAISE EXCEPTION 'A response''s respondent moves only on its own.'
          USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      RETURN NEW;
    END IF;
    IF (NEW.form_id, NEW.route, NEW.respondent_person_id, NEW.created_by,
        NEW.idempotency_key_hash, NEW.request_hash, NEW.proof_hash)
       IS DISTINCT FROM
       (OLD.form_id, OLD.route, OLD.respondent_person_id, OLD.created_by,
        OLD.idempotency_key_hash, OLD.request_hash, OLD.proof_hash) THEN
      RAISE EXCEPTION 'A response keeps its form, route, respondent and keys.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF OLD.status = 'submitted' THEN
      IF NEW.status <> 'submitted' OR NEW.form_version_id <> OLD.form_version_id
         OR EXISTS (SELECT FROM pg_catalog.jsonb_each(NEW.answers) AS a(key, value)
                     WHERE (OLD.answers -> a.key) IS DISTINCT FROM a.value) THEN
        RAISE EXCEPTION 'A submitted response stays submitted and pinned, and its answers are only cleared.'
          USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      NEW.submitted_at := OLD.submitted_at;
      NEW.retain_until := OLD.retain_until;
    END IF;
    IF NEW.spam_reason IS DISTINCT FROM OLD.spam_reason THEN
      NEW.spam_marked_at := CASE WHEN NEW.spam_reason IS NOT NULL THEN pg_catalog.now() END;
    END IF;
  END IF;
  IF NEW.status = 'submitted' AND (TG_OP = 'INSERT' OR OLD.status = 'draft') THEN
    SELECT f.retention_months INTO months
      FROM forms.form f WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.form_id;
    NEW.submitted_at := pg_catalog.now();
    NEW.retain_until := pg_catalog.now() + pg_catalog.make_interval(months => months);
  ELSIF TG_OP = 'INSERT' THEN
    NEW.submitted_at := NULL;
    NEW.retain_until := NULL;
  END IF;
  RETURN NEW;
END
$function$;

GRANT UPDATE (respondent_person_id) ON forms.response TO app_api;
GRANT UPDATE (subject_person_id) ON privacy.rights_request TO app_api;
