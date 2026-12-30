-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0548, down: scores are only ever shown as given. Which stages had
-- them adjusted is lost, apart from what the audit trail recorded.

ALTER TABLE grants.stage DROP COLUMN adjust_scores;
