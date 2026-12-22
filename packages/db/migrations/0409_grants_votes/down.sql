-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0409, down: no community votes. Dropping the tables would lose
-- every ballot and count, so this refuses, before it changes anything, while
-- there is a vote. Row-level security hides rows from migrator, but
-- validating a check reads every row whatever the policies. The audit events
-- the functions wrote stay, as the audit log is append-only. The owner roles
-- stay: the roles script makes and removes roles.

DO $refuse$
BEGIN
  ALTER TABLE grants.vote ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0409 cannot be rolled back while there are votes: their ballots would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DELETE FROM app.job_queue
 WHERE name IN ('grants.vote_links', 'grants.vote_links.dead',
                'grants.vote_link', 'grants.vote_link.dead');
SELECT pgboss.delete_queue('grants.vote_link');
SELECT pgboss.delete_queue('grants.vote_link.dead');
SELECT pgboss.delete_queue('grants.vote_links');
SELECT pgboss.delete_queue('grants.vote_links.dead');

DROP FUNCTION grants.cast_vote(text, uuid, bytea, uuid[], uuid);
DROP FUNCTION grants.join_vote(text, uuid, text, text, text, bytea, uuid);
DROP FUNCTION grants.public_vote(text, uuid, bytea);

DROP POLICY cast_vote_insert ON app.audit_event;
DROP POLICY join_vote_insert ON app.audit_event;
DROP POLICY cast_vote_select ON app.retention_policy;
DROP POLICY join_vote_select ON app.retention_policy;
DROP POLICY cast_vote_select ON app.tenant_module;
DROP POLICY join_vote_select ON app.tenant_module;
DROP POLICY public_vote_select ON app.tenant_module;
DROP POLICY cast_vote_select ON app.tenant;
DROP POLICY join_vote_select ON app.tenant;
DROP POLICY public_vote_select ON app.tenant;
DROP POLICY public_vote_select ON grants.round;
REVOKE INSERT (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
    ON app.audit_event FROM owner_grants_join_vote, owner_grants_cast_vote;
REVOKE SELECT (tenant_id, policy, days) ON app.retention_policy
  FROM owner_grants_join_vote, owner_grants_cast_vote;
REVOKE SELECT (tenant_id, id, currency) ON grants.round FROM owner_grants_public_vote;
REVOKE SELECT (tenant_id, module, enabled) ON app.tenant_module
  FROM owner_grants_public_vote, owner_grants_join_vote, owner_grants_cast_vote;
REVOKE SELECT (id, slug, status) ON app.tenant FROM owner_grants_cast_vote;
REVOKE SELECT (formats) ON app.tenant FROM owner_grants_join_vote;
REVOKE SELECT (id, slug, name, status) ON app.tenant
  FROM owner_grants_public_vote, owner_grants_join_vote;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id()
  FROM owner_grants_public_vote, owner_grants_join_vote, owner_grants_cast_vote;
REVOKE USAGE ON SCHEMA app, grants
  FROM owner_grants_public_vote, owner_grants_join_vote, owner_grants_cast_vote;

DROP TABLE grants.vote_count;
DROP TABLE grants.vote_day;
DROP TABLE grants.vote_ballot;
DROP TABLE grants.vote_mark;
DROP TABLE grants.vote_voter;
DROP FUNCTION grants.keep_vote_voter();
DROP TABLE grants.vote_option;
DROP FUNCTION grants.keep_vote_option();
DROP TABLE grants.vote;
DROP FUNCTION grants.start_vote_as_draft();
DROP FUNCTION grants.keep_vote();
