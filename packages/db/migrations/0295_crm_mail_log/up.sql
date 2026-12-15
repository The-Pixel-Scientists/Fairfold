-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0295 (#212, ADR 0062): emails logged against records. Each
-- funder has a logging address. Staff copy or forward an email to it, and
-- the email is attached to the people, organisations and grants it is about,
-- on their timelines, with its attachments scanned and stored.
--
-- The way in: the mail relay posts each message to the public route, which
-- checks the relay's secret and the message's authentication result, then
-- calls crm.receive_logged_email(), the approved definer function. With no
-- tenant set, it finds the tenant by the address's token and keeps the raw
-- message in crm.mail_inbox. Nothing else may write there.
--
-- The job: app_worker, as app_mail_log (roles script version 9), reads the
-- tenant's waiting messages. A message is logged only when it was sent by a
-- member of the team. It then matches people by address and their
-- organisations, and grants by link, reference or as an organisation's only
-- award, and stores each attachment as an upload is stored: scanned first,
-- kept only if clean. Either way the raw message is wiped, and the inbox
-- row keeps only its outcome.

DO $check$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'app_mail_log') THEN
    RAISE EXCEPTION 'Role app_mail_log does not exist. Run roles script version 9 or later before migration 0295.';
  END IF;
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'app_mail_log'
             AND (rolcanlogin OR rolbypassrls OR rolsuper OR rolcreaterole
                  OR rolcreatedb OR rolreplication)) THEN
    RAISE EXCEPTION 'Role app_mail_log must be NOLOGIN NOBYPASSRLS NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION.';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members
                 WHERE roleid = 'app_mail_log'::regrole AND member = 'app_worker'::regrole
                   AND set_option AND NOT inherit_option AND NOT admin_option) THEN
    RAISE EXCEPTION 'app_worker must be a member of app_mail_log WITH INHERIT FALSE, SET TRUE, ADMIN FALSE.';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles
                 WHERE rolname = 'owner_crm_receive_logged_email' AND NOT rolcanlogin) THEN
    RAISE EXCEPTION 'Role owner_crm_receive_logged_email does not exist. Run roles script version 9 or later before migration 0295.';
  END IF;
END
$check$;

-- The funder's logging address: one per tenant. The token is the part of
-- the address after the plus sign; a new one stops the old address working.
CREATE TABLE crm.mail_log_address (
  tenant_id uuid PRIMARY KEY,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE CHECK (token ~ '^[a-z2-7]{16}$'),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('crm.mail_log_address');
SELECT app.deny_command('crm.mail_log_address', 'DELETE');
CREATE INDEX mail_log_address_created_by ON crm.mail_log_address (tenant_id, created_by);
CREATE INDEX mail_log_address_updated_by ON crm.mail_log_address (tenant_id, updated_by);
CREATE TRIGGER set_created_at BEFORE INSERT ON crm.mail_log_address
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON crm.mail_log_address
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- A logged email: what staff need to read it again, and who logged it.
-- `direction` is `sent` when the team member wrote it, `received` when they
-- passed on a message someone else wrote. A second copy of the same message
-- (same Message-ID) is not logged twice.
CREATE TABLE crm.logged_email (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id text CHECK (char_length(message_id) BETWEEN 1 AND 998),
  logged_by uuid NOT NULL,
  direction text NOT NULL CHECK (direction IN ('sent', 'received')),
  subject text NOT NULL CHECK (char_length(subject) <= 998),
  sent_at timestamptz NOT NULL,
  from_name text CHECK (char_length(from_name) BETWEEN 1 AND 200),
  from_address text NOT NULL CHECK (char_length(from_address) BETWEEN 1 AND 320),
  to_addresses text[] NOT NULL DEFAULT '{}' CHECK (cardinality(to_addresses) <= 200),
  cc_addresses text[] NOT NULL DEFAULT '{}' CHECK (cardinality(cc_addresses) <= 200),
  body text NOT NULL CHECK (char_length(body) <= 200000),
  body_cut boolean NOT NULL DEFAULT false,
  erased_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, message_id),
  -- Erasure keeps the row and its times, and nothing that was written.
  CONSTRAINT logged_email_erased CHECK (erased_at IS NULL OR (
    subject = 'erased' AND body = 'erased' AND from_name IS NULL AND from_address = 'erased'
    AND to_addresses = '{}' AND cc_addresses = '{}' AND message_id IS NULL)),
  FOREIGN KEY (tenant_id, logged_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('crm.logged_email');
SELECT app.deny_command('crm.logged_email', 'INSERT');
SELECT app.deny_command('crm.logged_email', 'UPDATE');
SELECT app.deny_command('crm.logged_email', 'DELETE');
CREATE INDEX logged_email_logged_by ON crm.logged_email (tenant_id, logged_by);
CREATE INDEX logged_email_sent ON crm.logged_email (tenant_id, sent_at DESC);
CREATE TRIGGER set_created_at BEFORE INSERT ON crm.logged_email
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- Messages the relay handed in, and what became of each. `message` is held
-- only while the job has still to read it.
CREATE TABLE crm.mail_inbox (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  received_at timestamptz NOT NULL DEFAULT now(),
  request_id uuid NOT NULL,
  message bytea CHECK (octet_length(message) BETWEEN 1 AND 15728640),
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'logged', 'repeated', 'refused')),
  problem text CHECK (problem IN (
    'not_a_member', 'unreadable', 'nobody_matched', 'logging_off')),
  logged_email_id uuid,
  finished_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT mail_inbox_state CHECK (CASE status
    WHEN 'waiting' THEN message IS NOT NULL AND finished_at IS NULL AND problem IS NULL
      AND logged_email_id IS NULL
    WHEN 'refused' THEN message IS NULL AND finished_at IS NOT NULL AND problem IS NOT NULL
      AND logged_email_id IS NULL
    ELSE message IS NULL AND finished_at IS NOT NULL AND problem IS NULL
      AND logged_email_id IS NOT NULL
  END),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, logged_email_id) REFERENCES crm.logged_email (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('crm.mail_inbox');
SELECT app.deny_command('crm.mail_inbox', 'INSERT');
SELECT app.deny_command('crm.mail_inbox', 'UPDATE');
SELECT app.deny_command('crm.mail_inbox', 'DELETE');
CREATE INDEX mail_inbox_waiting ON crm.mail_inbox (tenant_id, received_at)
  WHERE status = 'waiting';
CREATE INDEX mail_inbox_received ON crm.mail_inbox (tenant_id, received_at DESC);
CREATE INDEX mail_inbox_logged_email ON crm.mail_inbox (tenant_id, logged_email_id)
  WHERE logged_email_id IS NOT NULL;

-- Who an email is about: its own correspondents by address, and the
-- organisations they are contacts for. A merge re-points party_id.
CREATE TABLE crm.logged_email_party (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  email_id uuid NOT NULL,
  party_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('from', 'to', 'cc', 'organisation')),
  PRIMARY KEY (tenant_id, email_id, party_id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, email_id) REFERENCES crm.logged_email (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('crm.logged_email_party');
SELECT app.deny_command('crm.logged_email_party', 'INSERT');
SELECT app.deny_command('crm.logged_email_party', 'DELETE');
CREATE INDEX logged_email_party_party ON crm.logged_email_party (tenant_id, party_id);
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF party_id ON crm.logged_email_party
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('party_id');

-- The grants an email is about. The application lives in grants, so this is
-- a reference, not a foreign key, as crm.interaction's sources are (ADR
-- 0016). `link` and `reference` came from the email's words, `only_grant`
-- from an organisation with one award, `staff` from a member.
CREATE TABLE crm.logged_email_record (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  email_id uuid NOT NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('grants.application')),
  entity_id uuid NOT NULL,
  matched_by text NOT NULL CHECK (matched_by IN ('link', 'reference', 'only_grant', 'staff')),
  added_by uuid,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, email_id, entity_type, entity_id),
  UNIQUE (tenant_id, id),
  CONSTRAINT logged_email_record_staff CHECK ((matched_by = 'staff') = (added_by IS NOT NULL)),
  FOREIGN KEY (tenant_id, email_id) REFERENCES crm.logged_email (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, added_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('crm.logged_email_record');
SELECT app.deny_command('crm.logged_email_record', 'UPDATE');
CREATE INDEX logged_email_record_entity
  ON crm.logged_email_record (tenant_id, entity_type, entity_id);
CREATE INDEX logged_email_record_added_by ON crm.logged_email_record (tenant_id, added_by)
  WHERE added_by IS NOT NULL;

-- An email's attachments, in the order they came. A clean one is a stored
-- file; any other keeps its name and why it was not stored.
CREATE TABLE crm.logged_email_file (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  email_id uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 99),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  file_id uuid,
  refusal text CHECK (refusal IN (
    'too_large', 'type_not_allowed', 'wrong_extension', 'infected', 'not_checked',
    'bad_file_name', 'too_many')),
  PRIMARY KEY (tenant_id, email_id, position),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_id),
  CONSTRAINT logged_email_file_stored CHECK ((file_id IS NULL) <> (refusal IS NULL)),
  FOREIGN KEY (tenant_id, email_id) REFERENCES crm.logged_email (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('crm.logged_email_file');
SELECT app.deny_command('crm.logged_email_file', 'INSERT');
SELECT app.deny_command('crm.logged_email_file', 'UPDATE');
SELECT app.deny_command('crm.logged_email_file', 'DELETE');

-- A logged email shows on each matched party's timeline as an email,
-- recorded by the member who logged it, with its subject as the summary.
ALTER TABLE crm.interaction ADD COLUMN logged_email_id uuid,
  ADD CONSTRAINT interaction_logged_email CHECK (
    logged_email_id IS NULL OR (source_module = 'crm' AND kind = 'email')),
  ADD FOREIGN KEY (tenant_id, logged_email_id) REFERENCES crm.logged_email (tenant_id, id)
    ON DELETE RESTRICT;
CREATE UNIQUE INDEX interaction_logged_email_party
  ON crm.interaction (tenant_id, logged_email_id, party_id) WHERE logged_email_id IS NOT NULL;

-- The API: the address and the inbox's outcomes, never a raw message.
GRANT SELECT, INSERT (tenant_id, token, enabled, created_by, updated_by),
      UPDATE (token, enabled, updated_by)
   ON crm.mail_log_address TO app_api;
GRANT SELECT (tenant_id, id, received_at, status, problem, logged_email_id, finished_at)
   ON crm.mail_inbox TO app_api;
GRANT SELECT ON crm.logged_email, crm.logged_email_party, crm.logged_email_file TO app_api;
GRANT SELECT, INSERT (tenant_id, email_id, entity_type, entity_id, matched_by, added_by), DELETE
   ON crm.logged_email_record TO app_api;
-- A merge re-points the parties an email is about.
GRANT UPDATE (party_id) ON crm.logged_email_party TO app_api;

-- Subject access reads what an email holds about a person, and erasure
-- finds its attachments.
GRANT SELECT ON crm.logged_email, crm.logged_email_party, crm.logged_email_file TO app_worker;
GRANT SELECT (logged_email_id) ON crm.interaction TO app_worker;

-- The job, as app_mail_log.
GRANT USAGE ON SCHEMA app, party, crm, grants TO app_mail_log;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO app_mail_log;
GRANT SELECT (tenant_id, id, enabled) ON crm.mail_log_address TO app_mail_log;
GRANT SELECT, UPDATE (message, status, problem, logged_email_id, finished_at)
   ON crm.mail_inbox TO app_mail_log;
GRANT SELECT, INSERT (tenant_id, message_id, logged_by, direction, subject, sent_at, from_name,
                      from_address, to_addresses, cc_addresses, body, body_cut)
   ON crm.logged_email TO app_mail_log;
GRANT SELECT, INSERT (tenant_id, email_id, party_id, role) ON crm.logged_email_party TO app_mail_log;
GRANT SELECT, INSERT (tenant_id, email_id, entity_type, entity_id, matched_by)
   ON crm.logged_email_record TO app_mail_log;
GRANT SELECT, INSERT (tenant_id, email_id, position, name, file_id, refusal)
   ON crm.logged_email_file TO app_mail_log;
GRANT SELECT (tenant_id, id, party_id, logged_email_id),
      INSERT (tenant_id, party_id, kind, occurred_at, source_module, summary, recorded_by,
              logged_email_id)
   ON crm.interaction TO app_mail_log;
GRANT SELECT (tenant_id, id, user_id, roles, status) ON app.membership TO app_mail_log;
GRANT SELECT (tenant_id, id, kind, status) ON party.party TO app_mail_log;
GRANT SELECT (tenant_id, id, email, user_id) ON party.person TO app_mail_log;
GRANT SELECT (tenant_id, subject_id, object_id, type, ends_on) ON party.relationship
   TO app_mail_log;
GRANT SELECT (tenant_id, id, organisation_id, applicant_person_id, external_reference)
   ON grants.application TO app_mail_log;
GRANT SELECT (tenant_id, application_id, outcome, released_at) ON grants.decision
   TO app_mail_log;
-- Attachments, stored as an upload is (migration 0118: a file app_worker
-- adds is a job's output; one app_mail_log adds is an upload).
GRANT SELECT, INSERT (tenant_id, name, content_type, size_bytes, created_by),
      UPDATE (scan_state, sha256, storage_key, scan_version, linked_at)
   ON app.file TO app_mail_log;
GRANT SELECT, INSERT (tenant_id, request_id, actor_kind, actor_id, action, entity_type, entity_id,
                      subject_party_id, changes, job_id, origin_membership_id)
   ON app.audit_event TO app_mail_log;
GRANT SELECT (tenant_id, policy, days) ON app.retention_policy TO app_mail_log;
-- The erased-party guards on the interaction and the parties run as it;
-- party.is_erased()'s owner grants its right (ADR 0023).
SET LOCAL ROLE owner_party_is_erased;
GRANT EXECUTE ON FUNCTION party.is_erased(uuid, uuid) TO app_mail_log;
RESET ROLE;

-- The approved definer function behind the public route. It runs only with
-- no tenant set, finds the tenant by an enabled address's token, refuses a
-- tenant that is not active, has crm off, or already holds 500 messages
-- waiting, and keeps the message. It returns the tenant, or null for every
-- refusal alike, and reads or returns no personal value.
CREATE FUNCTION crm.receive_logged_email(token text, message bytea, request_id uuid)
  RETURNS uuid
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  found_tenant uuid;
  waiting integer;
BEGIN
  IF app.current_tenant_id() IS NOT NULL
     OR receive_logged_email.token IS NULL
     OR receive_logged_email.token !~ '^[a-z2-7]{16}$'
     OR receive_logged_email.message IS NULL
     OR pg_catalog.octet_length(receive_logged_email.message) NOT BETWEEN 1 AND 15728640
     OR receive_logged_email.request_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT a.tenant_id INTO found_tenant
    FROM crm.mail_log_address a
    JOIN app.tenant t ON t.id = a.tenant_id
    JOIN app.tenant_module m ON m.tenant_id = a.tenant_id AND m.module = 'crm'
   WHERE a.token = receive_logged_email.token AND a.enabled
     AND t.status = 'active' AND m.enabled;
  IF found_tenant IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT pg_catalog.count(*) INTO waiting
    FROM crm.mail_inbox i
   WHERE i.tenant_id = found_tenant AND i.status = 'waiting';
  IF waiting >= 500 THEN
    RETURN NULL;
  END IF;
  INSERT INTO crm.mail_inbox (tenant_id, message, request_id)
  VALUES (found_tenant, receive_logged_email.message, receive_logged_email.request_id);
  RETURN found_tenant;
END
$function$;

GRANT USAGE ON SCHEMA app, crm TO owner_crm_receive_logged_email;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO owner_crm_receive_logged_email;
GRANT SELECT (id, status) ON app.tenant TO owner_crm_receive_logged_email;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module TO owner_crm_receive_logged_email;
GRANT SELECT (tenant_id, token, enabled) ON crm.mail_log_address
   TO owner_crm_receive_logged_email;
GRANT SELECT (tenant_id, status), INSERT (tenant_id, message, request_id) ON crm.mail_inbox
   TO owner_crm_receive_logged_email;

-- No tenant is set, so the tenant policies admit nothing, and these admit
-- only what the function reads and writes.
CREATE POLICY receive_logged_email_select ON app.tenant FOR SELECT
  TO owner_crm_receive_logged_email USING (status = 'active');
CREATE POLICY receive_logged_email_select ON app.tenant_module FOR SELECT
  TO owner_crm_receive_logged_email USING (module = 'crm');
CREATE POLICY receive_logged_email_select ON crm.mail_log_address FOR SELECT
  TO owner_crm_receive_logged_email USING (enabled);
CREATE POLICY receive_logged_email_select ON crm.mail_inbox FOR SELECT
  TO owner_crm_receive_logged_email USING (status = 'waiting');
CREATE POLICY receive_logged_email_insert ON crm.mail_inbox FOR INSERT
  TO owner_crm_receive_logged_email WITH CHECK (status = 'waiting');

REVOKE ALL ON FUNCTION crm.receive_logged_email(text, bytea, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.receive_logged_email(text, bytea, uuid) TO app_api;
GRANT CREATE ON SCHEMA crm TO owner_crm_receive_logged_email;
ALTER FUNCTION crm.receive_logged_email(text, bytea, uuid) OWNER TO owner_crm_receive_logged_email;
REVOKE CREATE ON SCHEMA crm FROM owner_crm_receive_logged_email;

-- Erasure: an email that is about an erased party keeps its row, times and
-- links, and loses everything that was written in it. Its attachments are
-- erased by the erasure job through app.erase_file().
GRANT SELECT (tenant_id, id, subject, body, from_name, from_address, to_addresses,
              cc_addresses, message_id, erased_at),
      UPDATE (subject, body, from_name, from_address, to_addresses, cc_addresses, message_id,
              erased_at)
   ON crm.logged_email TO owner_crm_erase_subject;
GRANT SELECT (tenant_id, email_id, party_id) ON crm.logged_email_party
   TO owner_crm_erase_subject;

GRANT CREATE ON SCHEMA crm TO owner_crm_erase_subject;
SET LOCAL ROLE owner_crm_erase_subject;
CREATE OR REPLACE FUNCTION crm.erase_subject(party_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  interactions integer;
  import_rows integer;
  references_cleared integer;
  emails integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM party.party p
   WHERE p.tenant_id = erase_tenant AND p.id = erase_subject.party_id AND p.status = 'erased';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A party''s crm data is erased only once the party is erased in this tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  UPDATE crm.interaction i SET summary = 'erased'
   WHERE i.tenant_id = erase_tenant AND i.party_id = erase_subject.party_id
     AND i.summary <> 'erased';
  GET DIAGNOSTICS interactions = ROW_COUNT;

  UPDATE crm.import_row r SET cells = '{}'
   WHERE r.tenant_id = erase_tenant AND r.cells <> '{}'
     AND (r.created_party_id = erase_subject.party_id
          OR r.duplicate_party_id = erase_subject.party_id);
  GET DIAGNOSTICS import_rows = ROW_COUNT;

  UPDATE crm.external_reference e SET external_id = 'erased:' || e.id::text, url = NULL
   WHERE e.tenant_id = erase_tenant AND e.party_id = erase_subject.party_id
     AND (e.external_id <> 'erased:' || e.id::text OR e.url IS NOT NULL);
  GET DIAGNOSTICS references_cleared = ROW_COUNT;

  UPDATE crm.logged_email m
     SET subject = 'erased', body = 'erased', from_name = NULL, from_address = 'erased',
         to_addresses = '{}', cc_addresses = '{}', message_id = NULL,
         erased_at = pg_catalog.now()
   WHERE m.tenant_id = erase_tenant AND m.erased_at IS NULL
     AND m.id IN (SELECT l.email_id FROM crm.logged_email_party l
                   WHERE l.tenant_id = erase_tenant AND l.party_id = erase_subject.party_id);
  GET DIAGNOSTICS emails = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object('crm.interaction', interactions,
                                       'crm.import_row', import_rows,
                                       'crm.external_reference', references_cleared,
                                       'crm.logged_email', emails);
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA crm FROM owner_crm_erase_subject;

SELECT pgboss.create_queue('crm.mail_log_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('crm.mail_log_fan_out',
  '{"policy": "standard", "deadLetter": "crm.mail_log_fan_out.dead"}');
SELECT pgboss.create_queue('crm.mail_log.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('crm.mail_log',
  '{"policy": "standard", "deadLetter": "crm.mail_log.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('crm.mail_log_fan_out.dead', 'platform'), ('crm.mail_log_fan_out', 'platform'),
         ('crm.mail_log.dead', 'tenant'), ('crm.mail_log', 'tenant');
