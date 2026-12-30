-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0502, up: what a record was put right to (ADR 0102).
--
-- A gift can be changed any number of times after it was sent to the
-- accounts. A member puts the accounts right after one change, and has to be
-- told of the next. finance.accounts_record.put_right_to keeps what the
-- income came to when they did: its currency, its day and its amount for each
-- fund, as the finance module writes them, only ever to be compared with what
-- it comes to now. It names no one.

ALTER TABLE finance.accounts_record
  ADD COLUMN put_right_to text
    CONSTRAINT accounts_record_put_right_to_length CHECK (
      octet_length(put_right_to) BETWEEN 1 AND 1048576),
  ADD CONSTRAINT accounts_record_put_right_to CHECK (
    (put_right_to IS NOT NULL) = (put_right_for IS NOT DISTINCT FROM 'changed_here'));
GRANT UPDATE (put_right_to) ON finance.accounts_record TO app_api;
