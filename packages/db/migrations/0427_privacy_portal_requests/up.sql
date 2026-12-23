-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0427, up: rights requests from the portal (#398, ADR 0070).
--
-- - privacy.rights_request gains the channel 'portal' and sent_by, the
--   membership of the person who sent it. The two go together: a request
--   staff log names no sender, and never changes into one that does.
-- - privacy.request_message: what the person and the funder write to each
--   other about a request. A message never changes. Erasure clears its text.
-- - privacy.request_reminder gains two kinds: 'received', to the staff who
--   may manage requests as soon as one arrives, and 'message', to the person
--   when the funder writes. The API writes these two; one a day for each
--   request and member, by the table's own key.
-- - privacy.portal_setting: one row for a tenant that has changed anything:
--   whether its portal takes requests, whether staff check who a person is
--   beyond their sign-in, and the tenant's own introduction.

ALTER TABLE privacy.rights_request
  DROP CONSTRAINT rights_request_channel_check,
  ADD CONSTRAINT rights_request_channel_check
    CHECK (channel IN ('email', 'post', 'phone', 'in_person', 'web_form', 'social_media',
      'other', 'portal')),
  ADD COLUMN sent_by uuid,
  ADD CONSTRAINT rights_request_sent_by_portal CHECK ((channel = 'portal') = (sent_by IS NOT NULL)),
  ADD FOREIGN KEY (tenant_id, sent_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT;
CREATE INDEX rights_request_sent_by ON privacy.rights_request (tenant_id, sent_by)
  WHERE sent_by IS NOT NULL;
-- One open request of a kind from one person: a second press sends nothing new.
CREATE UNIQUE INDEX rights_request_sent_once ON privacy.rights_request (tenant_id, sent_by, kind)
  WHERE sent_by IS NOT NULL AND clock_state <> 'closed';
GRANT INSERT (sent_by) ON privacy.rights_request TO app_api;
GRANT SELECT (sent_by) ON privacy.rights_request TO app_worker;

CREATE TABLE privacy.request_message (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  side text NOT NULL CHECK (side IN ('person', 'staff')),
  body text CHECK (char_length(body) BETWEEN 1 AND 4000)
    CONSTRAINT request_message_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  author_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, request_id) REFERENCES privacy.rights_request (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, author_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX request_message_request
  ON privacy.request_message (tenant_id, request_id, created_at);
SELECT app.enable_tenant_rls('privacy.request_message');
SELECT app.deny_command('privacy.request_message', 'UPDATE');
SELECT app.deny_command('privacy.request_message', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON privacy.request_message
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_text BEFORE INSERT OR UPDATE OF body ON privacy.request_message
  FOR EACH ROW EXECUTE FUNCTION privacy.refuse_erased_text('body');
GRANT SELECT, INSERT (tenant_id, request_id, side, body, author_id)
   ON privacy.request_message TO app_api;
GRANT SELECT ON privacy.request_message TO app_worker;

ALTER TABLE privacy.request_reminder
  DROP CONSTRAINT request_reminder_kind_check,
  ADD CONSTRAINT request_reminder_kind_check
    CHECK (kind IN ('due_soon', 'overdue', 'received', 'message'));
GRANT SELECT (tenant_id, id, request_id, kind, due_on, recipient_membership_id),
      INSERT (tenant_id, request_id, kind, due_on, recipient_membership_id)
   ON privacy.request_reminder TO app_api;

CREATE TABLE privacy.portal_setting (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  takes_requests boolean NOT NULL,
  -- Whether staff check who the person is, beyond the sign-in they confirmed.
  staff_check boolean NOT NULL,
  introduction text NOT NULL DEFAULT '' CHECK (char_length(introduction) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT portal_setting_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('privacy.portal_setting');
SELECT app.deny_command('privacy.portal_setting', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON privacy.portal_setting
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON privacy.portal_setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, takes_requests, staff_check, introduction, updated_by),
      UPDATE (takes_requests, staff_check, introduction, updated_by)
   ON privacy.portal_setting TO app_api;

-- Erasure clears the messages too. Replaced as its owner, so it keeps its
-- owner and grants (ADR 0023); the rest is as migration 0092 wrote it.
GRANT SELECT (tenant_id, request_id, body), UPDATE (body)
   ON privacy.request_message TO owner_privacy_erase_subject;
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

  RETURN pg_catalog.jsonb_build_object(
    'privacy.rights_request', requests, 'privacy.request_task', tasks,
    'privacy.request_message', messages);
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA privacy FROM owner_privacy_erase_subject;
