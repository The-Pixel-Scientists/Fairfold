-- SPDX-License-Identifier: AGPL-3.0-or-later

DROP TRIGGER set_updated_at ON grants.application_colleague;
ALTER TABLE grants.application_colleague DROP COLUMN updated_at;
DROP TRIGGER set_updated_at ON grants.award_condition;
REVOKE SELECT (updated_at) ON grants.award_condition FROM app_worker;
ALTER TABLE grants.award_condition DROP COLUMN updated_at;
