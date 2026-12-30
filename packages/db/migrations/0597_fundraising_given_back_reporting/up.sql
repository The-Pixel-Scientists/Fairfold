-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Reporting says what was given back, by the day it went (#1020), as
-- Fundraising does. Its reader needs to know which gifts were taken out,
-- why and when, which gift stands in for which, and whether one that never
-- cleared had reached the bank first. Codes, dates and ids: no note, no
-- name, and nothing of the payment but which gift it was.

GRANT SELECT (replaces_id, void_reason, voided_at, given_back_on, deposit_id)
   ON fundraising.gift TO app_warehouse;
GRANT SELECT (tenant_id, gift_id) ON fundraising.payment TO app_warehouse;
