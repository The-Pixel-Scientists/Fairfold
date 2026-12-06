-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0128, down: no loader, so nothing writes the reference lists
-- again. Versions already loaded stay. The owner role stays: the roles
-- script, not a migration, creates and removes roles.

DROP FUNCTION assure.load_reference_list(text, date, bytea, jsonb);
REVOKE SELECT (list_id),
       INSERT (list_id, designation_id, entry_kind, name_type, name, normalised_name, regime,
               designated_on, dates_of_birth, nationalities, country),
       UPDATE (superseded_at),
       DELETE
    ON assure.sanctions_entry FROM owner_assure_load_reference_list;
REVOKE SELECT (id, source, sha256, superseded_at),
       INSERT (source, published_on, sha256, row_count),
       UPDATE (last_checked_at, superseded_at)
    ON assure.reference_list FROM owner_assure_load_reference_list;
DROP POLICY loader_delete ON assure.sanctions_entry;
DROP POLICY loader_update ON assure.sanctions_entry;
DROP POLICY loader_insert ON assure.sanctions_entry;
DROP POLICY loader_select ON assure.sanctions_entry;
DROP POLICY loader_update ON assure.reference_list;
DROP POLICY loader_insert ON assure.reference_list;
DROP POLICY loader_select ON assure.reference_list;
REVOKE USAGE ON SCHEMA assure FROM owner_assure_load_reference_list;
