-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0500, up: what the accounts say is in a fund (ADR 0102). A
-- member copies the figure from the accounts package, with its day, and
-- Fund Accounting works out what is left from there: what came in less what
-- was paid since. The accounts stay the book of record, and what is left is
-- never stored. Caps copy the contracts in modules/funds/src/contracts;
-- test/funds/contracts.test.ts reads them back.
--
-- A figure is never changed. One copied wrongly is taken out, which keeps
-- the row, and another is added.

CREATE TABLE funds.accounts_figure (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id uuid NOT NULL,
  -- What was in the fund at the end of this day.
  as_at date NOT NULL
    CONSTRAINT accounts_figure_as_at CHECK (as_at >= DATE '2000-01-01' AND as_at < DATE '2101-01-01'),
  amount_minor bigint NOT NULL
    CONSTRAINT accounts_figure_amount CHECK (amount_minor BETWEEN 0 AND 100000000000),
  -- More was spent than the fund had. An amount has no sign (ADR 0041).
  overdrawn boolean NOT NULL DEFAULT false,
  -- Grants promised and not yet paid that the accounts had already taken off.
  promised_minor bigint NOT NULL DEFAULT 0
    CONSTRAINT accounts_figure_promised CHECK (promised_minor BETWEEN 0 AND 100000000000),
  currency text NOT NULL CONSTRAINT accounts_figure_currency CHECK (currency ~ '^[A-Z]{3}$'),
  note text NOT NULL DEFAULT ''
    CONSTRAINT accounts_figure_note_length CHECK (char_length(note) BETWEEN 0 AND 1000)
    CONSTRAINT accounts_figure_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  removed_at timestamptz,
  removed_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT accounts_figure_overdrawn CHECK (NOT overdrawn OR amount_minor > 0),
  CONSTRAINT accounts_figure_removed CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  -- A figure is in its fund's currency, which then cannot change.
  FOREIGN KEY (tenant_id, fund_id, currency) REFERENCES funds.fund (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, removed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX accounts_figure_once ON funds.accounts_figure (tenant_id, fund_id, as_at)
  WHERE removed_at IS NULL;
CREATE INDEX accounts_figure_fund ON funds.accounts_figure (tenant_id, fund_id, currency);
CREATE INDEX accounts_figure_created_by ON funds.accounts_figure (tenant_id, created_by);
CREATE INDEX accounts_figure_removed_by ON funds.accounts_figure (tenant_id, removed_by)
  WHERE removed_by IS NOT NULL;
SELECT app.enable_tenant_rls('funds.accounts_figure');
SELECT app.deny_command('funds.accounts_figure', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON funds.accounts_figure
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- A closed fund takes no new figure. One taken out stays out, at the
-- database's time, and nothing else about it changes. A fund this session
-- cannot see is left to the foreign key to refuse.
CREATE FUNCTION funds.check_accounts_figure()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT FROM funds.fund f
                WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.fund_id
                  AND f.closed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'A closed fund takes no new figure.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_figure_fund_closed';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'A figure that was taken out stays out.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_figure_is_removed';
  END IF;
  IF NEW.removed_at IS NOT NULL THEN
    NEW.removed_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_accounts_figure BEFORE INSERT OR UPDATE ON funds.accounts_figure
  FOR EACH ROW EXECUTE FUNCTION funds.check_accounts_figure();
GRANT SELECT,
      INSERT (tenant_id, fund_id, as_at, amount_minor, overdrawn, promised_minor, currency, note,
              created_by),
      UPDATE (removed_at, removed_by)
   ON funds.accounts_figure TO app_api;
GRANT SELECT (tenant_id, id, fund_id, as_at, amount_minor, overdrawn, promised_minor, currency,
              created_at, removed_at)
   ON funds.accounts_figure TO app_warehouse;

-- Where income goes that nobody named a fund for, such as the general fund.
ALTER TABLE funds.settings
  ADD COLUMN income_fund_id uuid,
  ADD FOREIGN KEY (tenant_id, income_fund_id) REFERENCES funds.fund (tenant_id, id)
    ON DELETE RESTRICT;
CREATE INDEX settings_income_fund ON funds.settings (tenant_id, income_fund_id)
  WHERE income_fund_id IS NOT NULL;
GRANT INSERT (income_fund_id), UPDATE (income_fund_id) ON funds.settings TO app_api;
