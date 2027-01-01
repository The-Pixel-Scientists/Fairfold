-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0735, down.

DROP TRIGGER forget_earlier_values ON impact.reported_figure;
