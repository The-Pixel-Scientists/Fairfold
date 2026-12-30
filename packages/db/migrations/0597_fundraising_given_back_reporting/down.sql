-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0597, down: Reporting reads only the gifts that stand.

REVOKE SELECT (replaces_id, void_reason, voided_at, given_back_on, deposit_id)
   ON fundraising.gift FROM app_warehouse;
REVOKE SELECT (tenant_id, gift_id) ON fundraising.payment FROM app_warehouse;
