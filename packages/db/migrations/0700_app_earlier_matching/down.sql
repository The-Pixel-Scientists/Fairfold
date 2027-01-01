-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0700, down.

DROP TRIGGER forget_earlier_values ON app.import_matching;
