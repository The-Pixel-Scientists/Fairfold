-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Puts back the erasure ledger rows that only the replaced database held
-- (restore.ts, ADR 0011), from the session's temporary table carried_row.
-- app.restore_erasure_ledger_row() inserts each, in its own tenant, writes
-- its audit event, and leaves a row the backup already has alone. A tenant
-- the backup does not hold has nobody to erase, so its rows are left out.

DO $carry$
DECLARE
  entry record;
BEGIN
  FOR entry IN
    SELECT c.* FROM pg_temp.carried_row c JOIN app.tenant t ON t.id = c.tenant_id
     ORDER BY c.tenant_id, c.erased_at, c.id
  LOOP
    PERFORM pg_catalog.set_config('app.tenant_id', entry.tenant_id::text, true);
    UPDATE pg_temp.carried_row c
       SET restored = app.restore_erasure_ledger_row(entry.id, entry.subject_party_id, entry.kind,
             entry.subject_key_id, entry.audit_event_id, entry.erased_at)
     WHERE c.id = entry.id;
  END LOOP;
END
$carry$;
