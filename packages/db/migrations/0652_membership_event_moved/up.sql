-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0652, up: everybody with a place at an event for members is
-- emailed when it moves (ADR 0041). The event keeps only where and when it
-- is now, so the notice holds what it was and what it is, in words, as they
-- stood when somebody changed it. They are the organisation's own words
-- about its event and name nobody.

ALTER TABLE membership.notice
  ADD COLUMN moved_from text CHECK (char_length(moved_from) BETWEEN 1 AND 1000),
  ADD COLUMN moved_to text CHECK (char_length(moved_to) BETWEEN 1 AND 1000),
  DROP CONSTRAINT notice_kind_check,
  ADD CONSTRAINT notice_kind_check CHECK (
    kind IN ('application', 'renewal', 'reminder', 'charge', 'ended', 'event', 'event_moved',
             'development')),
  ADD CONSTRAINT notice_moved CHECK (
    (kind = 'event_moved') = (moved_from IS NOT NULL)
    AND (moved_from IS NULL) = (moved_to IS NULL));
GRANT INSERT (moved_from, moved_to) ON membership.notice TO app_api;
