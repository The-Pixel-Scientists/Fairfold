-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0711, down.

DROP TRIGGER forget_earlier_values ON passport.bank_evidence;
DROP TRIGGER forget_earlier_values ON passport.extra_detail;
DROP TRIGGER set_updated_at ON passport.received_person;
ALTER TABLE passport.received_person DROP COLUMN updated_at;
