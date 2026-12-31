-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0651, down.

DROP TRIGGER forget_earlier ON volunteers.volunteer;
DROP FUNCTION volunteers.forget_earlier();
