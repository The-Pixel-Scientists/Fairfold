-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0127, up: staff may remove an organisation's identifier while it
-- is unverified, so a mistyped or wrong claim can go. A verified one is a
-- checked fact and stays: changing its number first clears its verification
-- (0005's trigger), and that change is in the value history. The other app
-- roles still never delete one. Nothing references an identifier's row.

DROP POLICY deny_delete ON party.organisation_identifier;
CREATE POLICY deny_delete ON party.organisation_identifier AS RESTRICTIVE FOR DELETE
  TO app_worker, app_queue, app_auth
  USING (false);
CREATE POLICY unverified_delete ON party.organisation_identifier AS RESTRICTIVE FOR DELETE
  TO app_api
  USING (verified_at IS NULL);
GRANT DELETE ON party.organisation_identifier TO app_api;
