-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0284, down: no organisation change requests. Every ask and
-- decision is lost; details already approved stay on the organisation.

DROP TRIGGER clear_erased_change_requests ON party.party;
DROP FUNCTION party.clear_erased_change_requests();
DROP TABLE party.organisation_change_request;
DROP FUNCTION party.refuse_erased_change_request();
