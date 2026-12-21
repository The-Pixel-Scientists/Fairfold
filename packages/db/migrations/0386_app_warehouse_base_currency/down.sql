-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0386, down: the warehouse no longer reads the base currency.
REVOKE SELECT (base_currency) ON app.tenant FROM app_warehouse;
