-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0484, down: the worker no longer reads an organisation's words.

REVOKE SELECT (wording) ON app.tenant FROM app_worker;
