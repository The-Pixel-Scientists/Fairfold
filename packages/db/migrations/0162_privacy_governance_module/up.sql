-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0162, up: let a rights request's task name the governance
-- module, registered with migration 0160.
--
-- The check keeps its name and shape and only widens, so every existing row
-- still passes. No row is read, written or rewritten, and no grant, policy
-- or column changes. The list copies moduleIds in
-- packages/domain/src/platform; privacy/contracts.test.ts reads it back so
-- neither can change alone.

ALTER TABLE privacy.request_task DROP CONSTRAINT request_task_module_id_check;
ALTER TABLE privacy.request_task ADD CONSTRAINT request_task_module_id_check
  CHECK (module_id IN (
    'platform', 'party', 'grants', 'crm', 'assure', 'forms', 'privacy', 'insight', 'impact',
    'governance'));
