-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0660, down.

DROP TRIGGER forget_earlier_values ON privacy.rights_request;
