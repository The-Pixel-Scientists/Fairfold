-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0119, down: take back app_worker's read of an organisation's
-- postcode.

REVOKE SELECT (address_postcode) ON party.organisation FROM app_worker;
