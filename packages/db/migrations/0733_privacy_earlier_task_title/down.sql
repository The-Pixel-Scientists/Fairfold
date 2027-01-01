-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0733, down.

DROP TRIGGER forget_earlier_values ON privacy.request_task;
