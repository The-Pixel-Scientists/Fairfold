-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0386, up: every type of the funder's own field reaches the
-- warehouse, money among them (#180), and a money field is in the funder's
-- base currency, so the warehouse reads it to name the currency.
GRANT SELECT (base_currency) ON app.tenant TO app_warehouse;
