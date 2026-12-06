-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0127, down: no app role deletes an identifier again. Those
-- already removed stay removed.

REVOKE DELETE ON party.organisation_identifier FROM app_api;
DROP POLICY unverified_delete ON party.organisation_identifier;
DROP POLICY deny_delete ON party.organisation_identifier;
SELECT app.deny_command('party.organisation_identifier', 'DELETE');
