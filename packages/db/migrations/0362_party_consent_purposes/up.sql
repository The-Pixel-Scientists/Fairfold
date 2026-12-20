-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0362, up: each funder's own consent purposes (ADR 0033).
--
-- app.tenant.consent_purposes holds what people can agree to be contacted
-- about, as {"purposes": [{"key", "label", "description", "archived"}]}
-- (packages/domain/src/platform/consent-purposes.ts). A tenant that has
-- saved none has the default, `future_funding`. The database checks the
-- shape only, an object of bounded size; the API checks each purpose, and
-- keeps every key once saved, so a funder archives a purpose it stops using.
--
-- Consent rows and suppressions took only `future_funding`. They now take
-- any key of the same shape, as engage.mailing.purpose already does (0173),
-- and the API checks the key against the tenant's purposes before it writes
-- one. party.record_unsubscribe() checks the shape the same way: the key it
-- is given comes from a token the API signed for one of the tenant's
-- purposes, and an archived purpose can still be unsubscribed from. Its
-- owner, rights and policies are unchanged.

ALTER TABLE app.tenant
  ADD COLUMN consent_purposes jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT tenant_consent_purposes CHECK (
      jsonb_typeof(consent_purposes) = 'object' AND octet_length(consent_purposes::text) <= 32768
    );

GRANT UPDATE (consent_purposes) ON app.tenant TO app_api;

ALTER TABLE party.consent DROP CONSTRAINT consent_purpose_check;
ALTER TABLE party.consent
  ADD CONSTRAINT consent_purpose_check CHECK (purpose ~ '^[a-z][a-z0-9_]{1,39}$');

ALTER TABLE party.suppression DROP CONSTRAINT suppression_purpose_check;
ALTER TABLE party.suppression
  ADD CONSTRAINT suppression_purpose_check CHECK (purpose ~ '^[a-z][a-z0-9_]{1,39}$');

-- Replaced as its owner (ADR 0023), so its owner and EXECUTE grants stay as
-- they are; the owner holds CREATE on the schema only for the replacement.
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
RESET ROLE;
REVOKE CREATE ON SCHEMA party FROM owner_party_record_unsubscribe;
