-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0568, up: a row of a historic documents manifest that matched
-- no record can be put right in its own import (#763).
--
-- A manifest names each old file and the reference of the grant or
-- organisation it belongs to. A row whose reference matched nothing was
-- kept as 'unmatched', and stayed so for good: sending the manifest again
-- with the reference put right, or after the missing grant was loaded,
-- changed nothing, because the API could add a row but could not rewrite
-- what an earlier send had kept for that row. The only way out was a
-- second import, which left the first with a row that never cleared.
--
-- The API may now rewrite the words a manifest row holds and the grant it
-- is matched to. The code does so only for a row that is still unmatched,
-- which has no file yet: a row that is waiting for its file, stored or
-- refused is left as it is. No row is read or changed by this migration,
-- so a table that already holds rows is untouched, and row-level security
-- and the table's checks (one record at most; matched unless 'unmatched')
-- are as they were. The API could already update organisation_id and
-- state; it still cannot delete a row.

GRANT UPDATE (file_name, reference, label, document_on, application_id)
   ON grants.historic_file TO app_api;
