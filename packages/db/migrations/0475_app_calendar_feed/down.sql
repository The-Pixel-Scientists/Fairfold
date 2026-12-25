-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0475, down: drop members' calendar links. Each one stops, and
-- its owner makes another after the next upgrade.

DROP TABLE app.calendar_feed;
