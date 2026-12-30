-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Three indexes on the published grants that no search can use (#1017).
-- atlas.open_grant has row-level security, and the operators its two GIN
-- indexes serve are not leakproof, so PostgreSQL tests the policy on every row
-- and never reads them, as migration 0050 says of the party tables. The search
-- by a funder's name no longer has a form open_funder_name can answer (#987),
-- and reads a few hundred rows. Every load of the file wrote to all three.

DROP INDEX atlas.open_grant_words, atlas.open_grant_recipient, atlas.open_funder_name;
