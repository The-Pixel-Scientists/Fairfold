-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0132, down: no budgets or payment schedules.

DROP TABLE grants.payment;
DROP TABLE grants.budget_line;
