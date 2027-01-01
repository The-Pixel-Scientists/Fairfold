-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0661, down.

DROP TRIGGER forget_earlier_values ON governance.decision_record;
