-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0532, down: no references for applicants. Who was named and what
-- referees wrote go with the tables.

DROP TABLE grants.reference_answer;
DROP TABLE grants.reference;
DROP TABLE grants.named_referee;
DROP TABLE grants.reference_setting;
DROP FUNCTION grants.keep_reference_answer();
DROP FUNCTION grants.keep_reference();
DROP FUNCTION grants.keep_reference_erased();
ALTER TABLE grants.round_entry DROP COLUMN referees_wanted;
