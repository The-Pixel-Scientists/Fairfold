-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0182, down: restore the check as migration 0162 wrote it.
--
-- Row-level security hides every tenant's rows from migrator, so this cannot
-- look for offending rows first, but adding a check reads every row whatever
-- the policies. The restore runs in a block that turns the check's
-- violation into a clear error, and the rollback then changes nothing. It
-- never deletes or rewrites data: restore the backup taken before the
-- rollback (ADR 0003).

DO $restore$
BEGIN
  ALTER TABLE privacy.request_task DROP CONSTRAINT request_task_module_id_check;
  ALTER TABLE privacy.request_task ADD CONSTRAINT request_task_module_id_check
    CHECK (module_id IN (
      'platform', 'party', 'grants', 'crm', 'assure', 'forms', 'privacy', 'insight', 'impact',
      'finance', 'governance', 'engage'));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0182 cannot be rolled back: request_task_module_id_check fails because a task names the connect module.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$restore$;
