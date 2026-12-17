-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0302, down: no finance system references or ledger layout.

DROP TABLE finance.ledger_layout;
DROP TABLE finance.reference;
DROP FUNCTION finance.check_ledger_change();
