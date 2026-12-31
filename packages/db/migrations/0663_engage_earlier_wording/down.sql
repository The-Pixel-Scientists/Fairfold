-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0663, down.

REVOKE DELETE, SELECT (tenant_id, entity_id) ON app.earlier_value FROM owner_engage_erase_subject;
DROP TRIGGER forget_erased_words ON engage.story;
DROP TRIGGER forget_earlier_values ON engage.story_consent;
DROP TRIGGER forget_earlier_values ON engage.story_picture;
DROP TRIGGER forget_earlier_values ON engage.story;
DROP TRIGGER forget_earlier_values ON engage.event;
DROP TRIGGER forget_earlier_values ON engage.mailing_template;
DROP TRIGGER forget_earlier_values ON engage.mailing;
DROP FUNCTION engage.forget_story_words();
