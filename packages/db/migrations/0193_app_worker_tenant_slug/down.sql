-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0193, down: the worker no longer reads its tenant's address. Its
-- earlier right on the table (0120) stays.

REVOKE SELECT (slug) ON app.tenant FROM app_worker;
