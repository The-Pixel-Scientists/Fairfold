-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0490, down: no volunteers schema. Every role, volunteer and
-- piece of evidence is lost.

DROP TABLE volunteers.thanks;
DROP TABLE volunteers.evidence;
DROP TABLE volunteers.stage_move;
DROP TABLE volunteers.involvement;
DROP TABLE volunteers.volunteer;
DROP TABLE volunteers.role_requirement;
DROP TABLE volunteers.role;
DROP TABLE volunteers.list_item;
DROP TABLE volunteers.requirement;
DROP TABLE volunteers.stage;
DROP TABLE volunteers.setting;
DROP FUNCTION volunteers.keep_move();
DROP FUNCTION volunteers.keep_erased();
REVOKE ALL ON SCHEMA volunteers FROM app_api, app_worker;
DROP SCHEMA volunteers;
