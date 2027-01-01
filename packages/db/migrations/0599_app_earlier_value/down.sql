-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0599, down. The earlier words go with the table.

DROP FUNCTION app.forget_earlier_values();
DROP TABLE app.earlier_value;
