-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0285, down: no events. Every event and who came to it is lost.

DROP TABLE engage.event_attendee;
DROP TABLE engage.event;
