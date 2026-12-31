-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0652, down: an email about an event that moved reads as any
-- other change to a place.

ALTER TABLE membership.notice
  DROP CONSTRAINT notice_moved,
  DROP COLUMN moved_from,
  DROP COLUMN moved_to,
  NO FORCE ROW LEVEL SECURITY;
UPDATE membership.notice SET kind = 'event' WHERE kind = 'event_moved';
ALTER TABLE membership.notice
  FORCE ROW LEVEL SECURITY,
  DROP CONSTRAINT notice_kind_check,
  ADD CONSTRAINT notice_kind_check CHECK (
    kind IN ('application', 'renewal', 'reminder', 'charge', 'ended', 'event', 'development'));
