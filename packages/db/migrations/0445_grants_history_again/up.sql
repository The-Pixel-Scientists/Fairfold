-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0445, up: loading grants history again (#387, ADR 0067).
--
-- A later file from the same system repeats the applications and payments
-- loaded before. Such a row is 'known': it is already in Fairfold and is left
-- as it is. A row whose application was loaded with no decision, and which now
-- has one, is ready, and loading it records the decision.

ALTER TABLE grants.history_row DROP CONSTRAINT history_row_state;
ALTER TABLE grants.history_row ADD CONSTRAINT history_row_state
  CHECK (state IN ('ready', 'problem', 'loaded', 'known'));
