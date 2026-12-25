-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0484, up: an organisation can say who its data protection
-- regulator is, with its other words (migration 0190). The worker writes the
-- emails about a breach's 72 hours, so it may now read those words.

GRANT SELECT (wording) ON app.tenant TO app_worker;
