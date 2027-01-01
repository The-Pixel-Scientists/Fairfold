-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0734, down.

DROP TRIGGER forget_earlier_values ON fundraising.declaration;
