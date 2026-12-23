-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0421, down: remove sharing. It refuses while a request, a
-- connection or a set of questions is kept, even one row-level security
-- hides from migrator: every other table here hangs from the first two. It
-- also stops while a copy job is queued. See 0420's down for why.

DO $refuse$
BEGIN
  ALTER TABLE passport.profile_request ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE passport.funder_connection ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE passport.request_template ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0421 cannot be rolled back while profile requests or shares are kept: they would be lost with the tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('passport.document_copy', 'passport.document_copy.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The document copy queue holds jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue WHERE name IN ('passport.document_copy', 'passport.document_copy.dead');
SELECT pgboss.delete_queue('passport.document_copy');
SELECT pgboss.delete_queue('passport.document_copy.dead');

SET LOCAL ROLE owner_passport_ask_again;
DROP FUNCTION passport.ask_again(uuid);
RESET ROLE;
SET LOCAL ROLE owner_passport_copy_shared_file;
DROP FUNCTION passport.copy_shared_file(uuid);
RESET ROLE;
SET LOCAL ROLE owner_passport_deliver_share;
DROP FUNCTION passport.deliver_share(uuid);
RESET ROLE;
SET LOCAL ROLE owner_party_is_erased;
REVOKE EXECUTE ON FUNCTION party.is_erased(uuid, uuid) FROM owner_passport_deliver_share;
RESET ROLE;
SET LOCAL ROLE owner_passport_open_request;
DROP FUNCTION passport.open_request(bytea);
RESET ROLE;
DROP POLICY ask_again_select ON app.tenant;
DROP POLICY ask_again_select ON app.tenant_module;
DROP POLICY copy_shared_file_select ON app.tenant;
DROP POLICY copy_shared_file_select ON app.tenant_module;
DROP POLICY deliver_share_select ON app.tenant;
DROP POLICY deliver_share_select ON app.tenant_module;
DROP POLICY open_request_select ON app.tenant;
DROP POLICY open_request_select ON app.tenant_module;
DROP POLICY copy_shared_file_select ON app.file;
DROP POLICY copy_shared_file_insert ON app.file;
DROP POLICY copy_shared_file_update ON app.file;
REVOKE ALL ON app.file FROM owner_passport_copy_shared_file;
REVOKE ALL (tenant_id, id, name, content_type, size_bytes, sha256, storage_key, scan_state,
            scan_version, linked_at, erased_at, created_by)
  ON app.file FROM owner_passport_copy_shared_file;

ALTER TABLE passport.profile_request DROP CONSTRAINT profile_request_tenant_id_asked_from_fkey;
DROP TABLE passport.share_document;
DROP TABLE passport.share_person;
DROP TABLE passport.share;
DROP TABLE passport.funder_connection;
DROP TABLE passport.received_document;
DROP TABLE passport.received_person;
DROP TABLE passport.received_profile;
DROP TABLE passport.profile_request;
DROP TABLE passport.request_template;
DROP FUNCTION passport.link_received_file();
DROP FUNCTION passport.keep_share_part();
DROP FUNCTION passport.keep_share();
DROP FUNCTION passport.keep_name();
DROP FUNCTION passport.keep_received_profile();
DROP FUNCTION passport.keep_request();

REVOKE SELECT (id, name, status) ON app.tenant FROM owner_passport_ask_again;
REVOKE SELECT (tenant_id, module, enabled) ON app.tenant_module FROM owner_passport_ask_again;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id() FROM owner_passport_ask_again;
REVOKE USAGE ON SCHEMA app, passport FROM owner_passport_ask_again;
REVOKE SELECT (id, name, status) ON app.tenant FROM owner_passport_copy_shared_file;
REVOKE SELECT (tenant_id, module, enabled) ON app.tenant_module FROM owner_passport_copy_shared_file;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id() FROM owner_passport_copy_shared_file;
REVOKE USAGE ON SCHEMA app, passport FROM owner_passport_copy_shared_file;
REVOKE SELECT (id, name, status) ON app.tenant FROM owner_passport_deliver_share;
REVOKE SELECT (tenant_id, module, enabled) ON app.tenant_module FROM owner_passport_deliver_share;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id() FROM owner_passport_deliver_share;
REVOKE USAGE ON SCHEMA app, party, passport FROM owner_passport_deliver_share;
REVOKE SELECT (id, name, status) ON app.tenant FROM owner_passport_open_request;
REVOKE SELECT (tenant_id, module, enabled) ON app.tenant_module FROM owner_passport_open_request;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id() FROM owner_passport_open_request;
REVOKE USAGE ON SCHEMA app, passport FROM owner_passport_open_request;
REVOKE SELECT (tenant_id, id, approved_on) ON passport.document_version FROM owner_passport_deliver_share;
REVOKE SELECT (tenant_id, id, file_id) ON passport.document_version FROM owner_passport_copy_shared_file;
