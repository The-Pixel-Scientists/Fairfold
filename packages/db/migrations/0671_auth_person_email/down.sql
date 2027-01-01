-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0671, down: drop auth.follow_email() and its owner's rights and
-- policies. Addresses it changed stay changed, with the earlier ones in the
-- value history. migrator owns the schema, so it may drop the function
-- (ADR 0023). The owner role stays: the roles script, not a migration,
-- creates and removes roles.

DROP FUNCTION auth.follow_email(uuid, uuid);

DROP POLICY follow_email_insert ON app.audit_event;
DROP POLICY follow_email_select ON app.retention_policy;
DROP POLICY follow_email_insert ON party.value_history;
DROP POLICY follow_email_update ON party.person;
DROP POLICY follow_email_select ON party.person;
DROP POLICY follow_email_lock ON party.party;
DROP POLICY follow_email_select ON party.party;
DROP POLICY follow_email_select ON auth."user";

REVOKE INSERT (tenant_id, request_id, actor_kind, action, entity_type, entity_id,
               subject_party_id, changes)
    ON app.audit_event FROM owner_auth_follow_email;
REVOKE SELECT (tenant_id, policy, days) ON app.retention_policy FROM owner_auth_follow_email;
REVOKE INSERT (tenant_id, party_id, party_kind, field_id, old_value, new_value)
    ON party.value_history FROM owner_auth_follow_email;
REVOKE SELECT (tenant_id, id, email, user_id), UPDATE (email)
    ON party.person FROM owner_auth_follow_email;
REVOKE SELECT (tenant_id, id, status), UPDATE (updated_at)
    ON party.party FROM owner_auth_follow_email;
REVOKE SELECT (id, email) ON auth."user" FROM owner_auth_follow_email;
SET LOCAL ROLE owner_party_is_erased;
REVOKE EXECUTE ON FUNCTION party.is_erased(uuid, uuid) FROM owner_auth_follow_email;
RESET ROLE;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id() FROM owner_auth_follow_email;
REVOKE USAGE ON SCHEMA app, auth, party FROM owner_auth_follow_email;
