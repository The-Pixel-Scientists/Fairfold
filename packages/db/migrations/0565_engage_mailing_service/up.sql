-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0565, up: the link to the funder's mailing service, such as
-- Mailchimp (ADR 0131, ADR 0033, issue 879). Fairfold sends it the people
-- who agreed to one purpose, and brings back who has unsubscribed there.
--
-- - engage.service_link: one connection to one service, with its sealed key,
--   the one audience there it fills and the one purpose it is for. One open
--   link for each tenant; an ended one keeps its record and loses its key.
-- - engage.service_share: a list, a segment or everyone who agreed, sent as
--   a tag.
-- - engage.service_person: an address that was sent, or will be, by the id
--   the service knows it by, whose it is, and what became of it. The id is
--   made from the address, so it goes once the service has deleted the person
--   or the link has ended with nothing still to be done about them there.
--
-- app_api sets the link and what is shared. app_worker alone reads the
-- sealed key, and alone records what the service answered.

CREATE TABLE engage.service_link (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service text NOT NULL CONSTRAINT service_link_service CHECK (service ~ '^[a-z][a-z0-9_]{1,39}$'),
  key_version integer CONSTRAINT service_link_key CHECK (key_version BETWEEN 1 AND 1000000),
  sealed_secret bytea
    CONSTRAINT service_link_sealed CHECK (octet_length(sealed_secret) BETWEEN 29 AND 4096),
  -- What the service calls the account.
  account_name text
    CONSTRAINT service_link_account_length CHECK (char_length(account_name) BETWEEN 1 AND 200)
    CONSTRAINT service_link_account_text CHECK (account_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The audiences there are to choose from, as last read: [{"id", "name", "people"}].
  audiences jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT service_link_audiences CHECK (
      jsonb_typeof(audiences) = 'array' AND jsonb_array_length(audiences) <= 1000
      AND octet_length(audiences::text) <= 524288),
  audience_id text
    CONSTRAINT service_link_audience CHECK (audience_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  audience_name text
    CONSTRAINT service_link_audience_length CHECK (char_length(audience_name) BETWEEN 1 AND 200)
    CONSTRAINT service_link_audience_text CHECK (audience_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  purpose text CONSTRAINT service_link_purpose CHECK (purpose ~ '^[a-z][a-z0-9_]{1,39}$'),
  status text NOT NULL DEFAULT 'new'
    CONSTRAINT service_link_status CHECK (status IN ('new', 'working', 'stopped', 'ending', 'ended')),
  problem text CONSTRAINT service_link_problem CHECK (problem ~ '^[a-z][a-z_]{0,39}$'),
  -- Who left there has been read up to this time.
  read_to timestamptz,
  -- When everybody waiting had last been dealt with.
  synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  -- When it was asked to end. It has ended once the last people have been dealt with.
  ended_at timestamptz,
  ended_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT service_link_secret CHECK ((sealed_secret IS NULL) = (key_version IS NULL)),
  CONSTRAINT service_link_chosen CHECK (
    (audience_id IS NULL) = (audience_name IS NULL) AND (audience_id IS NULL) = (purpose IS NULL)),
  CONSTRAINT service_link_stopped CHECK (
    (status <> 'stopped' OR problem IS NOT NULL)
    AND (problem IS NULL OR status IN ('stopped', 'ended'))),
  CONSTRAINT service_link_ended CHECK (
    (status IN ('ending', 'ended')) = (ended_at IS NOT NULL)
    AND (ended_at IS NULL) = (ended_by IS NULL)
    AND (status <> 'ended' OR sealed_secret IS NULL)),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, ended_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX service_link_open ON engage.service_link (tenant_id) WHERE status <> 'ended';
CREATE INDEX service_link_created_by ON engage.service_link (tenant_id, created_by);
CREATE INDEX service_link_updated_by ON engage.service_link (tenant_id, updated_by);
CREATE INDEX service_link_ended_by ON engage.service_link (tenant_id, ended_by)
  WHERE ended_by IS NOT NULL;
SELECT app.enable_tenant_rls('engage.service_link');
SELECT app.deny_command('engage.service_link', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.service_link
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON engage.service_link
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- A link keeps its service, and its audience and purpose once they are
-- chosen: the people it sent agreed to that purpose and no other. An ended
-- one never changes.
CREATE FUNCTION engage.check_service_link_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status = 'ended' THEN
    RAISE EXCEPTION 'An ended link does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'service_link_ended_fixed';
  END IF;
  IF OLD.status = 'ending' AND NEW.status NOT IN ('ending', 'ended') THEN
    RAISE EXCEPTION 'A link that is ending ends.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'service_link_ending_fixed';
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.service) IS DISTINCT FROM (OLD.tenant_id, OLD.id, OLD.service)
     OR OLD.audience_id IS NOT NULL
        AND (NEW.audience_id, NEW.purpose) IS DISTINCT FROM (OLD.audience_id, OLD.purpose) THEN
    RAISE EXCEPTION 'A link keeps its service, audience and purpose. End it and set up another.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'service_link_fixed';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_service_link_change BEFORE UPDATE ON engage.service_link
  FOR EACH ROW EXECUTE FUNCTION engage.check_service_link_change();
GRANT SELECT (tenant_id, id, service, key_version, account_name, audiences, audience_id,
              audience_name, purpose, status, problem, read_to, synced_at, created_at, created_by,
              updated_at, updated_by, ended_at, ended_by),
      INSERT (tenant_id, id, service, sealed_secret, key_version, created_by, updated_by),
      UPDATE (sealed_secret, key_version, audience_id, audience_name, purpose, status, problem,
              read_to, updated_by, ended_at, ended_by)
   ON engage.service_link TO app_api;
GRANT SELECT,
      UPDATE (sealed_secret, key_version, account_name, audiences, audience_name, status, problem,
              read_to, synced_at)
   ON engage.service_link TO app_worker;

CREATE TABLE engage.service_share (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL,
  audience_kind text NOT NULL
    CONSTRAINT service_share_audience_kind CHECK (audience_kind IN ('everyone', 'list', 'segment')),
  -- The crm list or segment, named by its id alone: it is another tool's.
  audience_id uuid,
  -- What the service calls them.
  tag text NOT NULL
    CONSTRAINT service_share_tag_length CHECK (char_length(tag) BETWEEN 1 AND 100)
    CONSTRAINT service_share_tag_text CHECK (tag !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  problem text CONSTRAINT service_share_problem CHECK (problem ~ '^[a-z][a-z_]{0,39}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  ended_at timestamptz,
  ended_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT service_share_audience CHECK ((audience_kind = 'everyone') = (audience_id IS NULL)),
  CONSTRAINT service_share_ended CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  FOREIGN KEY (tenant_id, link_id) REFERENCES engage.service_link (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, ended_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
-- One open share for each tag, whatever its capitals. The people a tag was
-- given to are remembered by the share, so an ended one keeps its row.
CREATE UNIQUE INDEX service_share_tag_once
  ON engage.service_share (tenant_id, link_id, lower(tag)) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX service_share_audience_once
  ON engage.service_share (tenant_id, link_id, audience_kind, audience_id) NULLS NOT DISTINCT
  WHERE ended_at IS NULL;
CREATE INDEX service_share_link ON engage.service_share (tenant_id, link_id);
CREATE INDEX service_share_created_by ON engage.service_share (tenant_id, created_by);
CREATE INDEX service_share_ended_by ON engage.service_share (tenant_id, ended_by)
  WHERE ended_by IS NOT NULL;
SELECT app.enable_tenant_rls('engage.service_share');
SELECT app.deny_command('engage.service_share', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.service_share
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT,
      INSERT (tenant_id, link_id, audience_kind, audience_id, tag, created_by),
      UPDATE (ended_at, ended_by)
   ON engage.service_share TO app_api;
GRANT SELECT, UPDATE (problem) ON engage.service_share TO app_worker;

CREATE TABLE engage.service_person (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL,
  person_id uuid NOT NULL,
  -- The service's id for the address. It is made from the address, so it is
  -- cleared once nothing more will be asked about the person there.
  external_id text
    CONSTRAINT service_person_external CHECK (external_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  state text NOT NULL DEFAULT 'waiting'
    CONSTRAINT service_person_state CHECK (state IN
      ('waiting', 'sent', 'left', 'bounced', 'stopped', 'away', 'refused', 'replaced', 'erased')),
  code text CONSTRAINT service_person_code CHECK (code ~ '^[a-z][a-z_]{0,39}$'),
  -- The shares whose tags they have there, and those they should have.
  share_ids uuid[] NOT NULL DEFAULT '{}'
    CONSTRAINT service_person_shares CHECK (
      cardinality(share_ids) <= 100 AND array_position(share_ids, NULL) IS NULL),
  wanted_ids uuid[] NOT NULL DEFAULT '{}'
    CONSTRAINT service_person_wanted CHECK (
      cardinality(wanted_ids) <= 100 AND array_position(wanted_ids, NULL) IS NULL),
  -- What the worker is to do next, or null for nothing.
  todo text CONSTRAINT service_person_todo CHECK (todo IN ('send', 'look', 'stop', 'replace', 'erase')),
  sent_at timestamptz,
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT service_person_once UNIQUE (tenant_id, link_id, external_id),
  CONSTRAINT service_person_known CHECK (external_id IS NOT NULL OR todo IS NULL),
  CONSTRAINT service_person_sent CHECK (state <> 'sent' OR sent_at IS NOT NULL),
  FOREIGN KEY (tenant_id, link_id) REFERENCES engage.service_link (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX service_person_person ON engage.service_person (tenant_id, person_id);
CREATE INDEX service_person_state ON engage.service_person (tenant_id, link_id, state, id);
CREATE INDEX service_person_todo ON engage.service_person (tenant_id, link_id, todo, id)
  WHERE todo IS NOT NULL;
SELECT app.enable_tenant_rls('engage.service_person');
SELECT app.deny_command('engage.service_person', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON engage.service_person
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON engage.service_person
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
-- Nobody who has been erased is sent (ADR 0027).
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON engage.service_person
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
-- And the id made from an erased person's address may be cleared and never set.
CREATE FUNCTION engage.refuse_erased_external_id()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.external_id IS NOT NULL AND NEW.external_id IS DISTINCT FROM OLD.external_id
     AND party.is_erased(NEW.tenant_id, NEW.person_id) THEN
    RAISE EXCEPTION 'The person has been erased.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER refuse_erased_external_id BEFORE UPDATE OF external_id ON engage.service_person
  FOR EACH ROW EXECUTE FUNCTION engage.refuse_erased_external_id();
-- app_api moves a person's rows when their record is merged, and nothing else.
GRANT SELECT, UPDATE (person_id) ON engage.service_person TO app_api;
GRANT SELECT,
      INSERT (tenant_id, link_id, person_id, external_id, wanted_ids, todo),
      UPDATE (external_id, state, code, share_ids, wanted_ids, todo, sent_at, checked_at)
   ON engage.service_person TO app_worker;

-- The worker finds who is on a list or in a segment, as the API does for a mailing.
GRANT SELECT (tenant_id, id, archived_at) ON crm.list TO app_worker;
GRANT SELECT (tenant_id, id, definition, archived_at) ON crm.segment TO app_worker;

-- Erasing a person asks the mailing service to delete them (ADR 0027).
-- Replaced as its owner (ADR 0023), so its owner and EXECUTE grant stay as
-- they are; the owner holds CREATE on the schema only for the replacement.
GRANT SELECT (tenant_id, person_id, external_id, todo), UPDATE (todo, wanted_ids)
   ON engage.service_person TO owner_engage_erase_subject;
GRANT CREATE ON SCHEMA engage TO owner_engage_erase_subject;
SET LOCAL ROLE owner_engage_erase_subject;
CREATE OR REPLACE FUNCTION engage.erase_subject(party_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  stories integer;
  pictures integer;
  drafted integer;
  sent integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM party.party p
   WHERE p.tenant_id = erase_tenant AND p.id = erase_subject.party_id AND p.status = 'erased';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A party''s stories are erased only once the party is erased in this tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  -- A draft forgets the picture, or nobody could publish it afterwards.
  DELETE FROM engage.story_picture p
   USING engage.story s
   WHERE p.tenant_id = erase_tenant AND s.tenant_id = p.tenant_id AND s.id = p.story_id
     AND s.state = 'draft'
     AND EXISTS (
       SELECT FROM engage.story_picture_person w
         JOIN engage.story_consent c ON c.tenant_id = w.tenant_id AND c.id = w.consent_id
        WHERE w.tenant_id = p.tenant_id AND w.picture_id = p.id
          AND c.person_id = erase_subject.party_id);
  GET DIAGNOSTICS drafted = ROW_COUNT;

  UPDATE engage.story_picture p SET file_id = NULL, alt_text = 'erased', caption = NULL, credit = NULL
   WHERE p.tenant_id = erase_tenant AND p.file_id IS NOT NULL
     AND EXISTS (
       SELECT FROM engage.story_picture_person w
         JOIN engage.story_consent c ON c.tenant_id = w.tenant_id AND c.id = w.consent_id
        WHERE w.tenant_id = p.tenant_id AND w.picture_id = p.id
          AND c.person_id = erase_subject.party_id);
  GET DIAGNOSTICS pictures = ROW_COUNT;

  UPDATE engage.story s
     SET title = 'erased', body = '',
         state = CASE s.state WHEN 'published' THEN 'withdrawn' ELSE s.state END,
         withdrawal_reason = CASE s.state WHEN 'published' THEN 'person_gone'
                                          ELSE s.withdrawal_reason END
   WHERE s.tenant_id = erase_tenant AND (s.title <> 'erased' OR s.body <> '')
     AND EXISTS (SELECT FROM engage.story_consent c
                  WHERE c.tenant_id = s.tenant_id AND c.story_id = s.id
                    AND c.person_id = erase_subject.party_id);
  GET DIAGNOSTICS stories = ROW_COUNT;

  -- What the pictures of a story already taken down said they showed.
  UPDATE engage.story_picture p SET alt_text = 'erased', caption = NULL, credit = NULL
   WHERE p.tenant_id = erase_tenant AND p.file_id IS NULL
     AND (p.alt_text <> 'erased' OR p.caption IS NOT NULL OR p.credit IS NOT NULL)
     AND EXISTS (SELECT FROM engage.story_consent c
                  WHERE c.tenant_id = p.tenant_id AND c.story_id = p.story_id
                    AND c.person_id = erase_subject.party_id);

  -- The mailing service still has them until the worker has asked it to delete
  -- them, which needs the id it knows them by. The worker then clears it.
  UPDATE engage.service_person s SET todo = 'erase', wanted_ids = '{}'
   WHERE s.tenant_id = erase_tenant AND s.person_id = erase_subject.party_id
     AND s.external_id IS NOT NULL AND s.todo IS DISTINCT FROM 'erase';
  GET DIAGNOSTICS sent = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object('engage.story', stories,
                                       'engage.story_picture', pictures + drafted,
                                       'engage.service_person', sent);
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA engage FROM owner_engage_erase_subject;

-- An unsubscribe at the mailing service is an unsubscribe here. The worker
-- records it in its job's own tenant, so the function now also answers the
-- worker where its tenant is the one it names. A worker with no tenant or
-- another is refused, and so is any other caller with a tenant set, as
-- before. Replaced as its owner, as above.
GRANT CREATE ON SCHEMA party TO owner_party_record_unsubscribe;
SET LOCAL ROLE owner_party_record_unsubscribe;
CREATE OR REPLACE FUNCTION party.record_unsubscribe(
  tenant_id uuid, person_id uuid, purpose text, channel text, address_hash bytea,
  hash_key_version integer, request_id uuid)
  RETURNS text
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  latest_state text;
  notice text;
  consent_id uuid;
  suppression_id uuid;
BEGIN
  IF session_user = 'app_worker'
       AND app.current_tenant_id() IS DISTINCT FROM record_unsubscribe.tenant_id
     OR session_user <> 'app_worker' AND app.current_tenant_id() IS NOT NULL
     OR record_unsubscribe.tenant_id IS NULL OR record_unsubscribe.person_id IS NULL
     OR record_unsubscribe.request_id IS NULL
     OR record_unsubscribe.purpose IS NULL
     OR record_unsubscribe.purpose !~ '^[a-z][a-z0-9_]{1,39}$'
     OR record_unsubscribe.channel IS NULL
     OR record_unsubscribe.channel NOT IN ('email', 'sms', 'phone', 'post')
     OR (record_unsubscribe.address_hash IS NULL) <> (record_unsubscribe.channel = 'post')
     OR (record_unsubscribe.hash_key_version IS NULL)
        <> (record_unsubscribe.address_hash IS NULL)
     OR pg_catalog.octet_length(record_unsubscribe.address_hash) <> 32
     OR record_unsubscribe.hash_key_version < 1 THEN
    RETURN 'refused';
  END IF;
  PERFORM FROM app.tenant t
   WHERE t.id = record_unsubscribe.tenant_id AND t.status = 'active';
  IF NOT FOUND THEN
    RETURN 'refused';
  END IF;
  PERFORM FROM party.person pe
    JOIN party.party pa ON pa.tenant_id = pe.tenant_id AND pa.id = pe.id
   WHERE pe.tenant_id = record_unsubscribe.tenant_id AND pe.id = record_unsubscribe.person_id
     AND pa.status <> 'erased'
     FOR NO KEY UPDATE OF pa;
  IF NOT FOUND THEN
    RETURN 'refused';
  END IF;

  SELECT c.state, c.privacy_notice_version INTO latest_state, notice
    FROM party.consent c
   WHERE c.tenant_id = record_unsubscribe.tenant_id AND c.person_id = record_unsubscribe.person_id
     AND c.purpose = record_unsubscribe.purpose AND c.channel = record_unsubscribe.channel
   ORDER BY c.recorded_at DESC
   LIMIT 1;
  IF latest_state = 'given' THEN
    consent_id := pg_catalog.gen_random_uuid();
    INSERT INTO party.consent (tenant_id, id, person_id, purpose, channel, state,
                               privacy_notice_version, source)
    VALUES (record_unsubscribe.tenant_id, consent_id, record_unsubscribe.person_id,
            record_unsubscribe.purpose, record_unsubscribe.channel, 'withdrawn', notice,
            'unsubscribe');
    INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type,
                                 entity_id, subject_party_id, changes)
    VALUES (record_unsubscribe.tenant_id, record_unsubscribe.request_id, 'system',
            'party.consent.recorded', 'party.consent', consent_id, record_unsubscribe.person_id,
            '{"party.consent.purpose": {}, "party.consent.channel": {}, "party.consent.state": {}, "party.consent.source": {}}');
  END IF;

  IF consent_id IS NOT NULL OR NOT EXISTS (
       SELECT FROM party.suppression s
        WHERE s.tenant_id = record_unsubscribe.tenant_id
          AND s.person_id = record_unsubscribe.person_id
          AND s.channel = record_unsubscribe.channel AND s.purpose = record_unsubscribe.purpose
          AND s.reason = 'unsubscribed'
          AND s.address_hash IS NOT DISTINCT FROM record_unsubscribe.address_hash) THEN
    suppression_id := pg_catalog.gen_random_uuid();
    INSERT INTO party.suppression (tenant_id, id, person_id, channel, purpose, reason, source,
                                   address_hash, hash_key_version)
    VALUES (record_unsubscribe.tenant_id, suppression_id, record_unsubscribe.person_id,
            record_unsubscribe.channel, record_unsubscribe.purpose, 'unsubscribed', 'unsubscribe',
            record_unsubscribe.address_hash, record_unsubscribe.hash_key_version);
    INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type,
                                 entity_id, subject_party_id, changes)
    VALUES (record_unsubscribe.tenant_id, record_unsubscribe.request_id, 'system',
            'party.suppression.added', 'party.suppression', suppression_id,
            record_unsubscribe.person_id,
            '{"party.suppression.channel": {}, "party.suppression.purpose": {}, "party.suppression.reason": {}, "party.suppression.source": {}, "party.suppression.address_hash": {}}');
    RETURN 'unsubscribed';
  END IF;
  RETURN 'already_unsubscribed';
END
$function$;
GRANT EXECUTE ON FUNCTION party.record_unsubscribe(uuid, uuid, text, text, bytea, integer, uuid)
   TO app_worker;
RESET ROLE;
REVOKE CREATE ON SCHEMA party FROM owner_party_record_unsubscribe;

-- service_scan is each tenant's hourly look, and holds the fan-out's id.
-- service_work is one piece of work on one link: a link's id, the task and
-- how often it was tried. Each run does one batch and asks for another.
SELECT pgboss.create_queue('engage.service_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('engage.service_scan',
  '{"policy": "standard", "deadLetter": "engage.service_scan.dead"}');
SELECT pgboss.create_queue('engage.service_work.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('engage.service_work',
  '{"policy": "standard", "deadLetter": "engage.service_work.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('engage.service_scan.dead', 'tenant'), ('engage.service_scan', 'tenant'),
         ('engage.service_work.dead', 'tenant'), ('engage.service_work', 'tenant');
