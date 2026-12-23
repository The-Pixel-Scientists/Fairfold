-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0422, down: no requests from the portal. A request that came from
-- there has nowhere to go, so the rollback stops while there are any.

ALTER TABLE privacy.rights_request NO FORCE ROW LEVEL SECURITY;
DO $check$
BEGIN
  IF EXISTS (SELECT FROM privacy.rights_request WHERE channel = 'portal') THEN
    RAISE EXCEPTION 'People have sent requests from the portal. This rollback would lose who sent them.';
  END IF;
END
$check$;
ALTER TABLE privacy.rights_request FORCE ROW LEVEL SECURITY;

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

  RETURN pg_catalog.jsonb_build_object(
    'privacy.rights_request', requests, 'privacy.request_task', tasks);
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA privacy FROM owner_privacy_erase_subject;

DROP TABLE privacy.portal_setting;
DROP TABLE privacy.request_message;

ALTER TABLE privacy.request_reminder NO FORCE ROW LEVEL SECURITY;
DELETE FROM privacy.request_reminder WHERE kind IN ('received', 'message');
ALTER TABLE privacy.request_reminder FORCE ROW LEVEL SECURITY;
REVOKE SELECT (tenant_id, id, request_id, kind, due_on, recipient_membership_id),
       INSERT (tenant_id, request_id, kind, due_on, recipient_membership_id)
    ON privacy.request_reminder FROM app_api;
ALTER TABLE privacy.request_reminder
  DROP CONSTRAINT request_reminder_kind_check,
  ADD CONSTRAINT request_reminder_kind_check CHECK (kind IN ('due_soon', 'overdue'));

ALTER TABLE privacy.rights_request
  DROP COLUMN sent_by,
  DROP CONSTRAINT rights_request_channel_check,
  ADD CONSTRAINT rights_request_channel_check
    CHECK (channel IN ('email', 'post', 'phone', 'in_person', 'web_form', 'social_media', 'other'));
