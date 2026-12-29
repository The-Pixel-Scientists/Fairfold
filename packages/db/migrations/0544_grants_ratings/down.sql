-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0544, down: no ratings. The thresholds an organisation chose and
-- every rating set by hand are lost.

DROP TABLE grants.rating_by_hand;
DROP TABLE grants.rating_setting;
