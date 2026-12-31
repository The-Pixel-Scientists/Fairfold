-- SPDX-License-Identifier: AGPL-3.0-or-later

DROP TRIGGER set_updated_at ON grants.payment;
ALTER TABLE grants.payment DROP COLUMN updated_at;
DROP TRIGGER set_updated_at ON grants.budget_line;
ALTER TABLE grants.budget_line DROP COLUMN updated_at;
