-- SPDX-License-Identifier: AGPL-3.0-or-later

DROP TRIGGER set_custom_changed_at ON grants.application;
DROP FUNCTION grants.set_custom_changed_at();
ALTER TABLE grants.application DROP COLUMN custom_changed_at;
