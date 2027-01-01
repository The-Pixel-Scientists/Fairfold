-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0680, down.

DROP TRIGGER forget_earlier_values ON grants.saved_view;
