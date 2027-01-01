-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0672, down.

DROP TRIGGER refuse_erased_party ON app.earlier_value;
