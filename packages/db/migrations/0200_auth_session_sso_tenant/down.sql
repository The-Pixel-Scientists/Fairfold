-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0200, down: sessions no longer remember which funder's single
-- sign-on vouched for them. Dropping the column drops its grant and check.

ALTER TABLE auth.session DROP COLUMN sso_tenant_id;
