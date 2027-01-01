-- SPDX-License-Identifier: AGPL-3.0-or-later

DROP TRIGGER note_accounts_link_change ON finance.accounts_link;
DROP FUNCTION finance.note_accounts_link_change();
ALTER TABLE finance.accounts_link
  DROP COLUMN settings_changed_at,
  DROP COLUMN credentials_changed_at,
  DROP COLUMN layout_changed_at;
