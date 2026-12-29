-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0565, down: no link to a mailing service. Dropping the tables
-- would lose who was sent and who left, so this refuses, before it changes
-- anything, while any of them holds a row, and while its queues hold jobs.
-- Row-level security hides every tenant's rows from migrator, but validating
-- a check reads every row whatever the policies. Outside development the
-- rollback is a restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE engage.service_link ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE engage.service_share ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE engage.service_person ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0565 cannot be rolled back while its tables hold rows: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
              WHERE name IN ('engage.service_scan', 'engage.service_scan.dead',
                             'engage.service_work', 'engage.service_work.dead')
                AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The queues of migration 0565 hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('engage.service_scan', 'engage.service_scan.dead',
                'engage.service_work', 'engage.service_work.dead');
SELECT pgboss.delete_queue('engage.service_scan');
SELECT pgboss.delete_queue('engage.service_scan.dead');
SELECT pgboss.delete_queue('engage.service_work');
SELECT pgboss.delete_queue('engage.service_work.dead');

-- Both functions go back to what migrations 0362 and 0436 made them.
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
  IF app.current_tenant_id() IS NOT NULL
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
REVOKE EXECUTE
    ON FUNCTION party.record_unsubscribe(uuid, uuid, text, text, bytea, integer, uuid)
  FROM app_worker;
RESET ROLE;
REVOKE CREATE ON SCHEMA party FROM owner_party_record_unsubscribe;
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

  RETURN pg_catalog.jsonb_build_object('engage.story', stories,
                                       'engage.story_picture', pictures + drafted);
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA engage FROM owner_engage_erase_subject;

REVOKE SELECT (tenant_id, id, archived_at) ON crm.list FROM app_worker;
REVOKE SELECT (tenant_id, id, definition, archived_at) ON crm.segment FROM app_worker;
DROP TABLE engage.service_person;
DROP FUNCTION engage.refuse_erased_external_id();
DROP TABLE engage.service_share;
DROP TABLE engage.service_link;
DROP FUNCTION engage.check_service_link_change();
