-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0541, down: payments are no longer matched to the bank. The
-- matches go with their tables; the payments and runs never held them.

DROP TABLE finance.bank_line_payment;
DROP TABLE finance.bank_line;
DROP FUNCTION finance.check_bank_line_payment();
DROP FUNCTION finance.check_bank_line();
