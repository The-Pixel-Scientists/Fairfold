-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0662, up: when a gift's donor or amount was last corrected. A
-- letter written before then thanked somebody else, or for another amount,
-- so the gift is still to be thanked for. Empty for a gift nobody corrected.

ALTER TABLE fundraising.gift ADD COLUMN thanks_due_since timestamptz;
GRANT UPDATE (thanks_due_since) ON fundraising.gift TO app_api;
