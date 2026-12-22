-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0434, down: no flags for shared bank details. The rollback stops
-- while any exist, because a flag and its dismissal are a member's record of
-- a check, and no app role may remove one.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM assure.duplicate_flag WHERE signal = 'shared_bank_details') THEN
    RAISE EXCEPTION 'Some duplicate flags are for shared bank details. Keep this migration.';
  END IF;
END
$check$;

ALTER TABLE assure.duplicate_flag DROP CONSTRAINT duplicate_flag_shared_account;
ALTER TABLE assure.duplicate_flag DROP CONSTRAINT duplicate_flag_dismiss_reason_check;
ALTER TABLE assure.duplicate_flag
  ADD CONSTRAINT duplicate_flag_dismiss_reason_check CHECK (dismiss_reason IN (
    'different_organisation', 'different_person', 'related_but_separate', 'duplicate_allowed',
    'merged'));
ALTER TABLE assure.duplicate_flag DROP CONSTRAINT duplicate_flag_signal_check;
ALTER TABLE assure.duplicate_flag
  ADD CONSTRAINT duplicate_flag_signal_check CHECK (signal IN
    ('shared_identifier', 'similar_name', 'shared_contact_point'));
