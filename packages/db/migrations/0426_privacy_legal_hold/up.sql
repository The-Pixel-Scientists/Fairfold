-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0426, up: legal hold (#398, ADR 0070). A named member of staff
-- holds everything about one person, for a reason and until a review
-- date, because a claim or an investigation needs it. While a hold is open,
-- the erasure engine refuses the person and the retention sweep leaves their
-- requests and form responses alone. Somebody lifts it; nothing ends it by itself,
-- and a lifted hold stays lifted. The engine reads this table through
-- Data Protection's own contract. Erasure clears a lifted hold's details.

CREATE TABLE privacy.legal_hold (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL,
  reason text NOT NULL
    CHECK (reason IN ('legal_claim', 'investigation', 'regulator', 'safeguarding', 'other')),
  details text CHECK (char_length(details) BETWEEN 1 AND 2000)
    CONSTRAINT legal_hold_details_text CHECK (details !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  review_on date NOT NULL,
  lifted_by uuid,
  lifted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT legal_hold_lifted CHECK ((lifted_by IS NULL) = (lifted_at IS NULL)),
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, lifted_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX legal_hold_person ON privacy.legal_hold (tenant_id, person_id);
CREATE INDEX legal_hold_open ON privacy.legal_hold (tenant_id, review_on) WHERE lifted_at IS NULL;
SELECT app.enable_tenant_rls('privacy.legal_hold');
SELECT app.deny_command('privacy.legal_hold', 'DELETE');

CREATE OR REPLACE FUNCTION privacy.refuse_erased_text()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  written CONSTANT text := pg_catalog.to_jsonb(NEW) ->> TG_ARGV[0];
  person uuid;
BEGIN
  IF written IS NULL OR written = 'erased' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'rights_request' THEN
    person := NEW.subject_person_id;
  ELSIF TG_TABLE_NAME = 'legal_hold' THEN
    person := NEW.person_id;
  ELSE
    SELECT r.subject_person_id INTO person
      FROM privacy.rights_request r
     WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.request_id;
  END IF;
  IF party.is_erased(NEW.tenant_id, person) THEN
    RAISE EXCEPTION 'An erased person''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

CREATE FUNCTION privacy.stamp_lifting()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.lifted_by IS NOT NULL
     AND (NEW.lifted_by IS DISTINCT FROM OLD.lifted_by OR NEW.review_on <> OLD.review_on) THEN
    RAISE EXCEPTION 'A lifted hold stays as it was lifted.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  NEW.lifted_at := CASE WHEN NEW.lifted_by IS NULL THEN NULL
                        WHEN OLD.lifted_by IS NULL THEN pg_catalog.now()
                        ELSE OLD.lifted_at END;
  RETURN NEW;
END
$function$;

CREATE TRIGGER set_created_at BEFORE INSERT ON privacy.legal_hold
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON privacy.legal_hold
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER stamp_lifting BEFORE UPDATE ON privacy.legal_hold
  FOR EACH ROW EXECUTE FUNCTION privacy.stamp_lifting();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON privacy.legal_hold
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
CREATE TRIGGER refuse_erased_text BEFORE INSERT OR UPDATE OF details ON privacy.legal_hold
  FOR EACH ROW EXECUTE FUNCTION privacy.refuse_erased_text('details');
GRANT SELECT,
      INSERT (tenant_id, person_id, reason, details, review_on, created_by, updated_by),
      UPDATE (person_id, reason, details, review_on, lifted_by, updated_by)
   ON privacy.legal_hold TO app_api;
GRANT SELECT ON privacy.legal_hold TO app_worker;

GRANT SELECT (tenant_id, person_id, details), UPDATE (details)
   ON privacy.legal_hold TO owner_privacy_erase_subject;
GRANT CREATE ON SCHEMA privacy TO owner_privacy_erase_subject;
SET LOCAL ROLE owner_privacy_erase_subject;
CREATE OR REPLACE FUNCTION privacy.erase_subject(party_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  requests integer;
  tasks integer;
  messages integer;
  holds integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM party.party p
   WHERE p.tenant_id = erase_tenant AND p.id = erase_subject.party_id AND p.status = 'erased';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A party''s privacy data is erased only once the party is erased in this tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  UPDATE privacy.rights_request r SET summary = NULL
   WHERE r.tenant_id = erase_tenant AND r.subject_person_id = erase_subject.party_id
     AND r.summary IS NOT NULL;
  GET DIAGNOSTICS requests = ROW_COUNT;

  UPDATE privacy.request_task t SET title = 'erased'
    FROM privacy.rights_request r
   WHERE t.tenant_id = erase_tenant AND r.tenant_id = t.tenant_id AND r.id = t.request_id
     AND r.subject_person_id = erase_subject.party_id AND t.title <> 'erased';
  GET DIAGNOSTICS tasks = ROW_COUNT;

  UPDATE privacy.request_message m SET body = NULL
    FROM privacy.rights_request r
   WHERE m.tenant_id = erase_tenant AND r.tenant_id = m.tenant_id AND r.id = m.request_id
     AND r.subject_person_id = erase_subject.party_id AND m.body IS NOT NULL;
  GET DIAGNOSTICS messages = ROW_COUNT;

  UPDATE privacy.legal_hold h SET details = NULL
   WHERE h.tenant_id = erase_tenant AND h.person_id = erase_subject.party_id
     AND h.details IS NOT NULL;
  GET DIAGNOSTICS holds = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object(
    'privacy.rights_request', requests, 'privacy.request_task', tasks,
    'privacy.request_message', messages, 'privacy.legal_hold', holds);
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA privacy FROM owner_privacy_erase_subject;
