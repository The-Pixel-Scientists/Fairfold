-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0412, up: a duplicate flag for bank details used by two payees
-- (ADR 0043, "Reused bank details"). Payments compares the details by
-- fingerprint and answers with two party ids; the flag holds those, the new
-- signal and its dismissal, as every flag does (migration 0110), and nothing
-- about the account. The new reason is for an account that is shared on
-- purpose, such as one charity holding another's money.

ALTER TABLE assure.duplicate_flag DROP CONSTRAINT duplicate_flag_signal_check;
ALTER TABLE assure.duplicate_flag
  ADD CONSTRAINT duplicate_flag_signal_check CHECK (signal IN
    ('shared_bank_details', 'shared_identifier', 'similar_name', 'shared_contact_point'));

ALTER TABLE assure.duplicate_flag DROP CONSTRAINT duplicate_flag_dismiss_reason_check;
ALTER TABLE assure.duplicate_flag
  ADD CONSTRAINT duplicate_flag_dismiss_reason_check CHECK (dismiss_reason IN (
    'different_organisation', 'different_person', 'related_but_separate', 'duplicate_allowed',
    'merged', 'shared_account'));
ALTER TABLE assure.duplicate_flag
  ADD CONSTRAINT duplicate_flag_shared_account CHECK (
    dismiss_reason <> 'shared_account' OR signal = 'shared_bank_details');
