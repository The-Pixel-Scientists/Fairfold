-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- When each part of the link to the accounts package was last changed by a
-- member. Its settings, its credentials and the layout of its file are saved
-- on pages of their own, and the worker writes to the same row each time it
-- reads the package. One time for the whole row would refuse a member's save
-- because of the worker's (ADR 0089). None of the three names anybody.

ALTER TABLE finance.accounts_link
  ADD COLUMN settings_changed_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN credentials_changed_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN layout_changed_at timestamptz NOT NULL DEFAULT now();

CREATE FUNCTION finance.note_accounts_link_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.start_on, NEW.sends, NEW.payments_as, NEW.arrive_as, NEW.accounts, NEW.donors_name,
      NEW.programme_category_id, NEW.fund_category_id, NEW.journal_id)
     IS DISTINCT FROM
     (OLD.start_on, OLD.sends, OLD.payments_as, OLD.arrive_as, OLD.accounts, OLD.donors_name,
      OLD.programme_category_id, OLD.fund_category_id, OLD.journal_id) THEN
    NEW.settings_changed_at := now();
  END IF;
  IF (NEW.account_name, NEW.sealed_secret, NEW.sign_in_as)
     IS DISTINCT FROM (OLD.account_name, OLD.sealed_secret, OLD.sign_in_as) THEN
    NEW.credentials_changed_at := now();
  END IF;
  IF NEW.file_layout IS DISTINCT FROM OLD.file_layout THEN
    NEW.layout_changed_at := now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER note_accounts_link_change BEFORE UPDATE ON finance.accounts_link
  FOR EACH ROW EXECUTE FUNCTION finance.note_accounts_link_change();

GRANT SELECT (settings_changed_at, credentials_changed_at, layout_changed_at)
   ON finance.accounts_link TO app_api;
