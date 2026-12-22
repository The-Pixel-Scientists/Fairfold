-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0402, up: let a data protection request's task name the twelve
-- tools registered with migration 0400.
--
-- The check keeps its name and shape and only widens, so every existing row
-- still passes. No row is read, written or rewritten, and no grant, policy
-- or column changes. The lists copy moduleIds in packages/domain/src/platform.

ALTER TABLE privacy.request_task DROP CONSTRAINT request_task_module_id_check;
ALTER TABLE privacy.request_task ADD CONSTRAINT request_task_module_id_check
  CHECK (module_id IN (
    'platform', 'party', 'grants', 'crm', 'assure', 'forms', 'privacy', 'insight', 'impact',
    'finance', 'governance', 'engage', 'connect', 'dca', 'funds', 'people', 'volunteers',
    'field', 'finder', 'fundraising', 'cases', 'membership', 'assist', 'atlas', 'passport'));
