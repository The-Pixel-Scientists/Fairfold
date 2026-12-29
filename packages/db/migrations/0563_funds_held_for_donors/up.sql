-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0563, up: funds held for donors (ADR 0133). A fund can keep its
-- capital apart from what may be spent, be charged for being looked after,
-- and record what its donor said about an award. Caps and lists copy the
-- contracts in modules/funds/src/contracts; test/funds/contracts.test.ts
-- reads them back.
--
-- Nothing here is a balance (ADR 0041, ADR 0102). An entry is one sum on one
-- day, never changed: one entered wrongly is taken out, which keeps the row,
-- and another is added. What is in a fund, and how much of it is capital, is
-- worked out from the entries each time it is read.

ALTER TABLE funds.fund
  -- Part of the fund is capital, which is kept or invested, not spent.
  ADD COLUMN keeps_capital boolean NOT NULL DEFAULT false,
  -- Gifts, and the Gift Aid on them, add to the capital.
  ADD COLUMN gifts_to_capital boolean NOT NULL DEFAULT false,
  -- The donor is asked about each award before it is made.
  ADD COLUMN ask_donor boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT fund_gifts_to_capital CHECK (keeps_capital OR NOT gifts_to_capital);
GRANT INSERT (keeps_capital, gifts_to_capital, ask_donor),
      UPDATE (keeps_capital, gifts_to_capital, ask_donor)
   ON funds.fund TO app_api;

-- As in migration 0409, with the three columns above.
CREATE OR REPLACE FUNCTION funds.check_fund()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.closed_at IS NOT NULL AND NEW.closed_at IS NOT NULL
     AND (NEW.name, NEW.code, NEW.type_key, NEW.currency, NEW.description, NEW.restriction,
          NEW.uses, NEW.spend_from, NEW.spend_by, NEW.keeps_capital, NEW.gifts_to_capital,
          NEW.ask_donor)
         IS DISTINCT FROM
         (OLD.name, OLD.code, OLD.type_key, OLD.currency, OLD.description, OLD.restriction,
          OLD.uses, OLD.spend_from, OLD.spend_by, OLD.keeps_capital, OLD.gifts_to_capital,
          OLD.ask_donor) THEN
    RAISE EXCEPTION 'A closed fund does not change. Open it again first.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fund_closed';
  END IF;
  IF NEW.closed_at IS NOT NULL AND OLD.closed_at IS NULL THEN
    IF EXISTS (SELECT FROM funds.budget_move m
                WHERE m.tenant_id = NEW.tenant_id AND m.status = 'requested'
                  AND NEW.id IN (m.from_fund_id, m.to_fund_id)) THEN
      RAISE EXCEPTION 'A fund with a move waiting does not close.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fund_move_waiting';
    END IF;
    NEW.closed_at := pg_catalog.now();
  ELSIF NEW.closed_at IS NOT NULL THEN
    NEW.closed_at := OLD.closed_at;
  END IF;
  RETURN NEW;
END
$function$;

-- How much of a figure from the accounts is capital. It can be more than the
-- whole, where what may be spent is overspent. Null where nobody has said.
ALTER TABLE funds.accounts_figure
  ADD COLUMN capital_minor bigint
    CONSTRAINT accounts_figure_capital CHECK (capital_minor BETWEEN 0 AND 100000000000);
GRANT INSERT (capital_minor) ON funds.accounts_figure TO app_api;

-- A way of charging funds for looking after them, in the organisation's own
-- words. How it is worked out never changes, so what was charged can always
-- be explained: a new rate is a new rule.
CREATE TABLE funds.charge_rule (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
    CONSTRAINT charge_rule_name_length CHECK (char_length(name) BETWEEN 1 AND 80)
    CONSTRAINT charge_rule_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  currency text NOT NULL CONSTRAINT charge_rule_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- held: a share, for a year, of what is in the fund. gifts: a share of the
  -- gifts that came in. set: a sum for a year.
  basis text NOT NULL CONSTRAINT charge_rule_basis CHECK (basis IN ('held', 'gifts', 'set')),
  -- Hundredths of a per cent: 150 is 1.5%.
  rate integer CONSTRAINT charge_rule_rate CHECK (rate BETWEEN 1 AND 10000),
  amount_minor bigint
    CONSTRAINT charge_rule_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  -- Which day's figure a share of what is held is taken of.
  measured text CONSTRAINT charge_rule_measured CHECK (measured IN ('start', 'end', 'average')),
  -- Whether a share of gifts counts the Gift Aid on them too.
  counts_gift_aid boolean NOT NULL DEFAULT false,
  every text NOT NULL
    CONSTRAINT charge_rule_every CHECK (every IN ('month', 'quarter', 'half_year', 'year')),
  -- Taken from the capital, in a fund that keeps some.
  from_capital boolean NOT NULL DEFAULT false,
  -- The fund it is paid to, such as the general fund.
  to_fund_id uuid,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, currency),
  CONSTRAINT charge_rule_worked CHECK (
    CASE basis
      WHEN 'held' THEN rate IS NOT NULL AND measured IS NOT NULL AND amount_minor IS NULL
                       AND NOT counts_gift_aid
      WHEN 'gifts' THEN rate IS NOT NULL AND measured IS NULL AND amount_minor IS NULL
      ELSE rate IS NULL AND measured IS NULL AND amount_minor IS NOT NULL AND NOT counts_gift_aid
    END),
  FOREIGN KEY (tenant_id, to_fund_id, currency) REFERENCES funds.fund (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX charge_rule_name_once ON funds.charge_rule (tenant_id, lower(name))
  WHERE archived_at IS NULL;
CREATE INDEX charge_rule_to_fund ON funds.charge_rule (tenant_id, to_fund_id, currency)
  WHERE to_fund_id IS NOT NULL;
CREATE INDEX charge_rule_created_by ON funds.charge_rule (tenant_id, created_by);
CREATE INDEX charge_rule_updated_by ON funds.charge_rule (tenant_id, updated_by);
SELECT app.enable_tenant_rls('funds.charge_rule');
SELECT app.deny_command('funds.charge_rule', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON funds.charge_rule
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON funds.charge_rule
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, name, currency, basis, rate, amount_minor, measured, counts_gift_aid,
              every, from_capital, to_fund_id, created_by, updated_by),
      UPDATE (name, archived_at, updated_by)
   ON funds.charge_rule TO app_api;

-- A fund that is charged under a rule, from a day. The rule's months, or
-- quarters, run from starts_on, which is never past the 28th, so that each
-- begins on the same day of its month. ends_on is the last day of the last
-- one charged for.
CREATE TABLE funds.fund_charge (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id uuid NOT NULL,
  rule_id uuid NOT NULL,
  currency text NOT NULL CONSTRAINT fund_charge_currency CHECK (currency ~ '^[A-Z]{3}$'),
  starts_on date NOT NULL
    CONSTRAINT fund_charge_starts CHECK (
      starts_on >= DATE '2000-01-01' AND starts_on < DATE '2101-01-01'
      AND extract(day FROM starts_on) <= 28),
  ends_on date CONSTRAINT fund_charge_ends CHECK (ends_on < DATE '2102-01-01'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, fund_id),
  -- One that ends before it starts was never charged.
  CONSTRAINT fund_charge_order CHECK (ends_on >= starts_on - 1),
  FOREIGN KEY (tenant_id, fund_id, currency) REFERENCES funds.fund (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, rule_id, currency) REFERENCES funds.charge_rule (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
-- A fund is under a rule once at a time.
CREATE UNIQUE INDEX fund_charge_once ON funds.fund_charge (tenant_id, fund_id, rule_id)
  WHERE ends_on IS NULL;
CREATE INDEX fund_charge_fund ON funds.fund_charge (tenant_id, fund_id, currency);
CREATE INDEX fund_charge_rule ON funds.fund_charge (tenant_id, rule_id, currency);
CREATE INDEX fund_charge_created_by ON funds.fund_charge (tenant_id, created_by);
CREATE INDEX fund_charge_updated_by ON funds.fund_charge (tenant_id, updated_by);
SELECT app.enable_tenant_rls('funds.fund_charge');
SELECT app.deny_command('funds.fund_charge', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON funds.fund_charge
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON funds.fund_charge
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, fund_id, rule_id, currency, starts_on, created_by, updated_by),
      UPDATE (ends_on, updated_by)
   ON funds.fund_charge TO app_api;

-- A sum that moved in a fund on a day, that no gift or award tells Fairfold
-- of. The amount has no sign (ADR 0041): the kind says which way it went.
--   charge            out of the fund, for looking after it
--   income, gain      in, from what the fund is invested in
--   loss              out, from what it is invested in
--   release           from the capital to what may be spent
--   keep              from what may be spent to the capital
CREATE TABLE funds.entry (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id uuid NOT NULL,
  kind text NOT NULL
    CONSTRAINT entry_kind CHECK (kind IN ('charge', 'income', 'gain', 'loss', 'release', 'keep')),
  moved_on date NOT NULL
    CONSTRAINT entry_moved_on CHECK (moved_on >= DATE '2000-01-01' AND moved_on < DATE '2101-01-01'),
  amount_minor bigint NOT NULL
    CONSTRAINT entry_amount CHECK (amount_minor BETWEEN 0 AND 100000000000),
  currency text NOT NULL CONSTRAINT entry_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- It is the capital it goes into or out of. A move between the two has no side of its own.
  on_capital boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT ''
    CONSTRAINT entry_note_length CHECK (char_length(note) BETWEEN 0 AND 1000)
    CONSTRAINT entry_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The fund a charge was paid to.
  to_fund_id uuid,
  -- For a charge under a rule: the days it is for, what it was worked out
  -- on, and what the rule came to, which the amount may differ from.
  fund_charge_id uuid,
  covers_from date,
  covers_to date,
  base_minor bigint
    CONSTRAINT entry_base CHECK (base_minor BETWEEN 0 AND 100000000000),
  worked_minor bigint
    CONSTRAINT entry_worked CHECK (worked_minor BETWEEN 0 AND 100000000000),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  removed_at timestamptz,
  removed_by uuid,
  UNIQUE (tenant_id, id),
  -- Only a charge that was due can come to nothing.
  CONSTRAINT entry_some CHECK (amount_minor > 0 OR fund_charge_id IS NOT NULL),
  CONSTRAINT entry_charge_only CHECK (
    kind = 'charge' OR (to_fund_id IS NULL AND fund_charge_id IS NULL)),
  CONSTRAINT entry_two_funds CHECK (to_fund_id <> fund_id),
  CONSTRAINT entry_no_side CHECK (kind NOT IN ('release', 'keep') OR NOT on_capital),
  CONSTRAINT entry_due CHECK (
    (fund_charge_id IS NULL) = (covers_from IS NULL)
    AND (fund_charge_id IS NULL) = (covers_to IS NULL)
    AND (fund_charge_id IS NULL) = (worked_minor IS NULL)
    AND (fund_charge_id IS NOT NULL OR base_minor IS NULL)
    AND covers_to >= covers_from),
  CONSTRAINT entry_after CHECK (moved_on >= covers_to),
  -- Someone who takes another amount than the rule came to says why.
  CONSTRAINT entry_reasoned CHECK (worked_minor IS NULL OR amount_minor = worked_minor OR note <> ''),
  CONSTRAINT entry_removed CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  FOREIGN KEY (tenant_id, fund_id, currency) REFERENCES funds.fund (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, to_fund_id, currency) REFERENCES funds.fund (tenant_id, id, currency)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, fund_charge_id, fund_id)
    REFERENCES funds.fund_charge (tenant_id, id, fund_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, removed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
-- The same days are never charged twice. check_entry() refuses days that
-- overlap another charge under the same rule; this also stops two members
-- who take one charge at the same moment.
CREATE UNIQUE INDEX entry_charged_once ON funds.entry (tenant_id, fund_charge_id, covers_from)
  WHERE removed_at IS NULL AND fund_charge_id IS NOT NULL;
CREATE INDEX entry_fund ON funds.entry (tenant_id, fund_id, currency);
CREATE INDEX entry_to_fund ON funds.entry (tenant_id, to_fund_id, currency)
  WHERE to_fund_id IS NOT NULL;
CREATE INDEX entry_fund_charge ON funds.entry (tenant_id, fund_charge_id, fund_id)
  WHERE fund_charge_id IS NOT NULL;
CREATE INDEX entry_created_by ON funds.entry (tenant_id, created_by);
CREATE INDEX entry_removed_by ON funds.entry (tenant_id, removed_by) WHERE removed_by IS NOT NULL;
SELECT app.enable_tenant_rls('funds.entry');
SELECT app.deny_command('funds.entry', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON funds.entry
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- A closed fund takes nothing new, and only a fund that keeps capital has
-- entries on it. One taken out stays out, at the database's time, and
-- nothing else about it changes. A fund this session cannot see is left to
-- the foreign key to refuse.
CREATE FUNCTION funds.check_entry()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT FROM funds.fund f
                WHERE f.tenant_id = NEW.tenant_id AND f.id IN (NEW.fund_id, NEW.to_fund_id)
                  AND f.closed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'A closed fund takes nothing new.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'entry_fund_closed';
    END IF;
    IF (NEW.on_capital OR NEW.kind IN ('release', 'keep'))
       AND EXISTS (SELECT FROM funds.fund f
                    WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.fund_id
                      AND NOT f.keeps_capital) THEN
      RAISE EXCEPTION 'This fund keeps no capital.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'entry_no_capital';
    END IF;
    IF NEW.fund_charge_id IS NOT NULL
       AND EXISTS (SELECT
                     FROM funds.fund_charge mine
                     JOIN funds.fund_charge c
                       ON c.tenant_id = mine.tenant_id AND c.fund_id = mine.fund_id
                          AND c.rule_id = mine.rule_id
                     JOIN funds.entry e ON e.tenant_id = c.tenant_id AND e.fund_charge_id = c.id
                    WHERE mine.tenant_id = NEW.tenant_id AND mine.id = NEW.fund_charge_id
                      AND e.removed_at IS NULL
                      AND e.covers_from <= NEW.covers_to AND e.covers_to >= NEW.covers_from) THEN
      RAISE EXCEPTION 'These days have been charged for already.'
        USING ERRCODE = 'unique_violation', CONSTRAINT = 'entry_charged_once';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'An entry that was taken out stays out.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'entry_is_removed';
  END IF;
  IF NEW.removed_at IS NOT NULL THEN
    NEW.removed_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_entry BEFORE INSERT OR UPDATE ON funds.entry
  FOR EACH ROW EXECUTE FUNCTION funds.check_entry();
GRANT SELECT,
      INSERT (tenant_id, fund_id, kind, moved_on, amount_minor, currency, on_capital, note,
              to_fund_id, fund_charge_id, covers_from, covers_to, base_minor, worked_minor,
              created_by),
      UPDATE (removed_at, removed_by)
   ON funds.entry TO app_api;

-- An entry dated up to the day of a figure from the accounts is taken to be
-- in that figure already. One the accounts did not have yet, such as a
-- charge finance had still to post, is named here, so that it counts once.
CREATE TABLE funds.figure_left_out (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  figure_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT figure_left_out_once UNIQUE (tenant_id, figure_id, entry_id),
  FOREIGN KEY (tenant_id, figure_id) REFERENCES funds.accounts_figure (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, entry_id) REFERENCES funds.entry (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX figure_left_out_entry ON funds.figure_left_out (tenant_id, entry_id);
SELECT app.enable_tenant_rls('funds.figure_left_out');
SELECT app.deny_command('funds.figure_left_out', 'UPDATE');
SELECT app.deny_command('funds.figure_left_out', 'DELETE');
GRANT SELECT, INSERT (tenant_id, figure_id, entry_id) ON funds.figure_left_out TO app_api;

-- What a fund's donor said about an award from it, as staff recorded it. The
-- award belongs to another tool, so it is named as funds.allocation names
-- one, before it is decided or after. The latest that stands is the donor's
-- view. The organisation decides, whatever the donor said.
CREATE TABLE funds.donor_view (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id uuid NOT NULL,
  -- Who said it: the fund's donor then. A fund whose donor changes keeps
  -- what the last one said, and it is not taken for the new one's.
  donor_party_id uuid NOT NULL,
  source_module text NOT NULL
    CONSTRAINT donor_view_source_module CHECK (source_module ~ '^[a-z]{1,30}$'),
  source_kind text NOT NULL
    CONSTRAINT donor_view_source_kind CHECK (source_kind ~ '^[a-z][a-z_]{0,62}$'),
  source_id uuid NOT NULL,
  answer text NOT NULL
    CONSTRAINT donor_view_answer CHECK (answer IN ('suggested', 'agreed', 'declined', 'no_reply')),
  given_on date NOT NULL
    CONSTRAINT donor_view_given_on CHECK (
      given_on >= DATE '2000-01-01' AND given_on < DATE '2101-01-01'),
  note text NOT NULL DEFAULT ''
    CONSTRAINT donor_view_note_length CHECK (char_length(note) BETWEEN 0 AND 1000)
    CONSTRAINT donor_view_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  removed_at timestamptz,
  removed_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT donor_view_removed CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  FOREIGN KEY (tenant_id, fund_id) REFERENCES funds.fund (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, donor_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, removed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX donor_view_fund ON funds.donor_view (tenant_id, fund_id);
CREATE INDEX donor_view_donor ON funds.donor_view (tenant_id, donor_party_id);
CREATE INDEX donor_view_source
  ON funds.donor_view (tenant_id, source_module, source_kind, source_id);
CREATE INDEX donor_view_created_by ON funds.donor_view (tenant_id, created_by);
CREATE INDEX donor_view_removed_by ON funds.donor_view (tenant_id, removed_by)
  WHERE removed_by IS NOT NULL;
SELECT app.enable_tenant_rls('funds.donor_view');
SELECT app.deny_command('funds.donor_view', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON funds.donor_view
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- Nothing more is recorded of an erased donor.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF donor_party_id ON funds.donor_view
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');
-- An erasure empties the note, and nobody writes another.
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF note ON funds.donor_view
  FOR EACH ROW WHEN (NEW.note <> '') EXECUTE FUNCTION party.refuse_erased_party('donor_party_id');

-- One taken out stays out, at the database's time. The words of one are
-- only ever emptied, which an erasure of the donor does whether or not it
-- was taken out.
CREATE FUNCTION funds.check_donor_view()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.note <> OLD.note AND NEW.note <> '' THEN
    RAISE EXCEPTION 'What a donor said is only ever emptied.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'donor_view_note_fixed';
  END IF;
  IF OLD.removed_at IS NOT NULL THEN
    IF (NEW.removed_at, NEW.removed_by) IS DISTINCT FROM (OLD.removed_at, OLD.removed_by) THEN
      RAISE EXCEPTION 'A view that was taken out stays out.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'donor_view_is_removed';
    END IF;
  ELSIF NEW.removed_at IS NOT NULL THEN
    NEW.removed_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_donor_view BEFORE UPDATE ON funds.donor_view
  FOR EACH ROW EXECUTE FUNCTION funds.check_donor_view();
-- A merge of two parties moves the donor.
GRANT SELECT,
      INSERT (tenant_id, fund_id, donor_party_id, source_module, source_kind, source_id, answer,
              given_on, note, created_by),
      UPDATE (donor_party_id, removed_at, removed_by)
   ON funds.donor_view TO app_api;

-- Subject access, which the worker answers, includes what a donor said, and
-- an erasure, which it also runs, empties the words.
GRANT SELECT, UPDATE (note) ON funds.donor_view TO app_worker;
