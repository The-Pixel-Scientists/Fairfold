-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- A record the accounts package refused is worked out again when a member
-- sends it again: its day, its amount and its lines. Its currency is part of
-- that (#740). Without this right it kept the first one, so a gift changed
-- from pounds to dollars went as the new amount in pounds. The table's own
-- trigger still keeps the currency of a record that was sent or is in a file.

GRANT UPDATE (currency) ON finance.accounts_record TO app_api;
