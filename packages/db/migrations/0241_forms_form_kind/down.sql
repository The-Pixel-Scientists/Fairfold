-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0241, down: drop the form's kind and app_api's right to set it.

REVOKE INSERT (kind), UPDATE (kind) ON forms.form FROM app_api;
ALTER TABLE forms.form DROP COLUMN kind;
