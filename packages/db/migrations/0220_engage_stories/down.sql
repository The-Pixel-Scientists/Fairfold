-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0220, down: remove stories and their consents.

DROP TABLE engage.story_consent;
DROP TABLE engage.story;
DROP FUNCTION engage.keep_published_story();
DROP FUNCTION engage.check_story_change();
