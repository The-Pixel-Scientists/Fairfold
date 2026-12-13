-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0230, down: no spending history. What has been spent on each
-- budget line so far stays on the line (migration 0216).

DROP TABLE grants.spend_report;
