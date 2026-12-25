-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0482, down: a funder no longer says which organisation it is.

DROP TRIGGER refuse_erased_party ON finder.funder;
ALTER TABLE finder.funder DROP COLUMN organisation_id;
