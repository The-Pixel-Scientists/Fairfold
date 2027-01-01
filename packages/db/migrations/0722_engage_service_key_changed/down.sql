-- SPDX-License-Identifier: AGPL-3.0-or-later

DROP TRIGGER note_service_key_change ON engage.service_link;
DROP FUNCTION engage.note_service_key_change();
ALTER TABLE engage.service_link DROP COLUMN key_changed_at;
