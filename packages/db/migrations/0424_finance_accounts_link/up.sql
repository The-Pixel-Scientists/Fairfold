-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0424, up: the link to the funder's accounts package (ADR 0041,
-- ADR 0073, issue 389). The package stays the book of record: nothing here
-- is a balance, and what it says about a record is kept only to be shown.
--
-- - finance.accounts_link: one connection to one package, with its sealed
--   credentials, what is sent and how. One open link for each tenant; an
--   ended one keeps its records and loses its credentials.
-- - finance.accounts_item: the package's own accounts, bank accounts,
--   categories and options, copied so a person can choose from them. The
--   worker replaces them each time it asks.
-- - finance.accounts_mapping: the account and category option a programme,
--   a fund or a kind of money owed is sent to.
-- - finance.accounts_contact: which of the package's contacts a payee is.
-- - finance.accounts_record: one record sent, or left out with a reason.
--   What it holds is what was agreed when a member sent it. A record is
--   sent once for each link: the same source has one record for each kind
--   and turn.
--
-- app_worker sends and reads back; it can change only what the package
-- answered. No role but the worker can read the sealed credentials.

CREATE TABLE finance.accounts_link (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package text NOT NULL CONSTRAINT accounts_link_package CHECK (package ~ '^[a-z][a-z0-9_]{1,39}$'),
  -- The part of the credentials that is no secret, such as a client id.
  account_name text
    CONSTRAINT accounts_link_account_name CHECK (account_name ~ '^[A-Za-z0-9._@:-]{1,200}$'),
  sealed_secret bytea
    CONSTRAINT accounts_link_sealed CHECK (octet_length(sealed_secret) BETWEEN 29 AND 4096),
  key_version integer CONSTRAINT accounts_link_key CHECK (key_version BETWEEN 1 AND 1000000),
  -- What the package says it is a link to.
  organisation_name text
    CONSTRAINT accounts_link_organisation_length CHECK (char_length(organisation_name) BETWEEN 1 AND 200)
    CONSTRAINT accounts_link_organisation_text CHECK (organisation_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  organisation_currency text
    CONSTRAINT accounts_link_currency CHECK (organisation_currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'new'
    CONSTRAINT accounts_link_status CHECK (status IN ('new', 'working', 'stopped', 'ended')),
  problem text CONSTRAINT accounts_link_problem CHECK (problem ~ '^[a-z][a-z_]{0,39}$'),
  -- Nothing dated before this is offered.
  start_on date NOT NULL CONSTRAINT accounts_link_start CHECK (start_on >= DATE '2000-01-01'),
  sends text[] NOT NULL
    CONSTRAINT accounts_link_sends CHECK (
      cardinality(sends) <= 10 AND array_position(sends, NULL) IS NULL
      AND sends <@ ARRAY['awards', 'payments', 'returns', 'repayments', 'owed']::text[]),
  payments_as text NOT NULL
    CONSTRAINT accounts_link_payments_as CHECK (payments_as IN ('spend', 'bill')),
  arrive_as text NOT NULL
    CONSTRAINT accounts_link_arrive_as CHECK (arrive_as IN ('draft', 'approved')),
  -- The account codes a record goes to where its mapping names no other.
  accounts jsonb NOT NULL DEFAULT '{}'
    CONSTRAINT accounts_link_accounts CHECK (
      jsonb_typeof(accounts) = 'object' AND octet_length(accounts::text) <= 4096),
  programme_category_id text
    CONSTRAINT accounts_link_programme_category CHECK (programme_category_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  fund_category_id text
    CONSTRAINT accounts_link_fund_category CHECK (fund_category_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  refreshed_at timestamptz,
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  ended_at timestamptz,
  ended_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT accounts_link_secret CHECK ((sealed_secret IS NULL) = (key_version IS NULL)),
  CONSTRAINT accounts_link_stopped CHECK ((status = 'stopped') = (problem IS NOT NULL)),
  CONSTRAINT accounts_link_ended CHECK (
    (status = 'ended') = (ended_at IS NOT NULL) AND (ended_at IS NULL) = (ended_by IS NULL)
    AND (status <> 'ended' OR sealed_secret IS NULL)),
  CONSTRAINT accounts_link_categories CHECK (programme_category_id <> fund_category_id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, ended_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX accounts_link_open ON finance.accounts_link (tenant_id) WHERE status <> 'ended';
CREATE INDEX accounts_link_created_by ON finance.accounts_link (tenant_id, created_by);
CREATE INDEX accounts_link_updated_by ON finance.accounts_link (tenant_id, updated_by);
CREATE INDEX accounts_link_ended_by ON finance.accounts_link (tenant_id, ended_by)
  WHERE ended_by IS NOT NULL;
SELECT app.enable_tenant_rls('finance.accounts_link');
SELECT app.deny_command('finance.accounts_link', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON finance.accounts_link
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finance.accounts_link
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- A link keeps its package, and an ended one never changes.
CREATE FUNCTION finance.check_accounts_link_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status = 'ended' THEN
    RAISE EXCEPTION 'An ended link does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_link_ended_fixed';
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.package) IS DISTINCT FROM (OLD.tenant_id, OLD.id, OLD.package) THEN
    RAISE EXCEPTION 'A link keeps its package. End it and set up another.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_link_fixed';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_accounts_link_change BEFORE UPDATE ON finance.accounts_link
  FOR EACH ROW EXECUTE FUNCTION finance.check_accounts_link_change();
GRANT SELECT (tenant_id, id, package, account_name, key_version, organisation_name,
              organisation_currency, status, problem, start_on, sends, payments_as, arrive_as,
              accounts, programme_category_id, fund_category_id, refreshed_at, checked_at,
              created_at, created_by, updated_at, updated_by, ended_at, ended_by),
      INSERT (tenant_id, id, package, account_name, sealed_secret, key_version, start_on, sends,
              payments_as, arrive_as, accounts, created_by, updated_by),
      UPDATE (account_name, sealed_secret, key_version, status, problem, start_on, sends,
              payments_as, arrive_as, accounts, programme_category_id, fund_category_id,
              updated_by, ended_at, ended_by)
   ON finance.accounts_link TO app_api;
GRANT SELECT,
      UPDATE (organisation_name, organisation_currency, status, problem, refreshed_at, checked_at)
   ON finance.accounts_link TO app_worker;

CREATE TABLE finance.accounts_item (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL,
  kind text NOT NULL
    CONSTRAINT accounts_item_kind CHECK (kind IN ('account', 'bank', 'category', 'option')),
  -- An account's code, or the package's own id for a category or an option.
  external_id text NOT NULL
    CONSTRAINT accounts_item_external CHECK (external_id ~ '^[A-Za-z0-9 ._:/#-]{1,100}$'),
  parent_id text
    CONSTRAINT accounts_item_parent CHECK (parent_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  name text NOT NULL
    CONSTRAINT accounts_item_name_length CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT accounts_item_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- What sort of account the package says it is, such as an expense.
  class text CONSTRAINT accounts_item_class CHECK (class ~ '^[a-z][a-z_]{0,39}$'),
  UNIQUE (tenant_id, id),
  CONSTRAINT accounts_item_once UNIQUE (tenant_id, link_id, kind, external_id),
  CONSTRAINT accounts_item_child CHECK ((kind = 'option') = (parent_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, link_id) REFERENCES finance.accounts_link (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('finance.accounts_item');
SELECT app.deny_command('finance.accounts_item', 'UPDATE');
GRANT SELECT ON finance.accounts_item TO app_api;
GRANT SELECT, DELETE, INSERT (tenant_id, link_id, kind, external_id, parent_id, name, class)
   ON finance.accounts_item TO app_worker;

-- A programme or a fund is another tool's, named by its id alone. A kind of
-- money owed is named by its key.
CREATE TABLE finance.accounts_mapping (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL,
  subject text NOT NULL
    CONSTRAINT accounts_mapping_subject CHECK (subject IN ('programme', 'fund', 'owed_kind')),
  subject_key text NOT NULL
    CONSTRAINT accounts_mapping_subject_key CHECK (subject_key ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  account_code text
    CONSTRAINT accounts_mapping_account CHECK (account_code ~ '^[A-Za-z0-9 ._:/#-]{1,100}$'),
  option_id text CONSTRAINT accounts_mapping_option CHECK (option_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT accounts_mapping_once UNIQUE (tenant_id, link_id, subject, subject_key),
  CONSTRAINT accounts_mapping_something CHECK (num_nonnulls(account_code, option_id) > 0),
  FOREIGN KEY (tenant_id, link_id) REFERENCES finance.accounts_link (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX accounts_mapping_updated_by ON finance.accounts_mapping (tenant_id, updated_by);
SELECT app.enable_tenant_rls('finance.accounts_mapping');
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finance.accounts_mapping
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, link_id, subject, subject_key, account_code, option_id, updated_by),
      UPDATE (account_code, option_id, updated_by)
   ON finance.accounts_mapping TO app_api;

CREATE TABLE finance.accounts_contact (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL,
  party_id uuid NOT NULL,
  external_id text NOT NULL
    CONSTRAINT accounts_contact_external CHECK (external_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT accounts_contact_once UNIQUE (tenant_id, link_id, party_id),
  FOREIGN KEY (tenant_id, link_id) REFERENCES finance.accounts_link (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX accounts_contact_party ON finance.accounts_contact (tenant_id, party_id);
SELECT app.enable_tenant_rls('finance.accounts_contact');
SELECT app.deny_command('finance.accounts_contact', 'UPDATE');
SELECT app.deny_command('finance.accounts_contact', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON finance.accounts_contact
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF party_id
  ON finance.accounts_contact
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('party_id');
GRANT SELECT ON finance.accounts_contact TO app_api;
GRANT SELECT, INSERT (tenant_id, link_id, party_id, external_id)
   ON finance.accounts_contact TO app_worker;

CREATE TABLE finance.accounts_record (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL,
  -- What it is in Fairfold, and what it becomes in the package.
  kind text NOT NULL
    CONSTRAINT accounts_record_kind CHECK (kind IN
      ('award', 'bill', 'payment', 'return', 'repayment', 'owed', 'owed_receipt')),
  source_id uuid NOT NULL,
  -- An award's figure changes, so each change is a turn of its own.
  turn integer NOT NULL DEFAULT 1 CONSTRAINT accounts_record_turn CHECK (turn BETWEEN 1 AND 1000),
  party_id uuid,
  -- What the package is given to tell it by.
  number text NOT NULL CONSTRAINT accounts_record_number CHECK (number ~ '^FF-[A-Z0-9]{6,20}$'),
  dated date NOT NULL CONSTRAINT accounts_record_dated CHECK (dated >= DATE '2000-01-01'),
  due_on date,
  amount_minor bigint NOT NULL
    CONSTRAINT accounts_record_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT accounts_record_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- An award that went down takes money off what was recorded.
  down boolean NOT NULL DEFAULT false,
  detail text NOT NULL DEFAULT ''
    CONSTRAINT accounts_record_detail_length CHECK (char_length(detail) BETWEEN 0 AND 300)
    CONSTRAINT accounts_record_detail_text CHECK (detail !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- Where in Fairfold it came from, for the console to link to.
  path text CONSTRAINT accounts_record_path CHECK (path ~ '^(/[A-Za-z0-9_-]+)+$'),
  -- The accounts and categories agreed when it was sent.
  lines jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT accounts_record_lines CHECK (
      jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) <= 100
      AND octet_length(lines::text) <= 65536),
  -- The record it settles, such as the bill a payment pays.
  settles_id uuid,
  status text NOT NULL
    CONSTRAINT accounts_record_status CHECK (status IN ('waiting', 'sent', 'failed', 'left_out')),
  reason text NOT NULL DEFAULT ''
    CONSTRAINT accounts_record_reason_length CHECK (char_length(reason) BETWEEN 0 AND 1000)
    CONSTRAINT accounts_record_reason_text CHECK (reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  problem text CONSTRAINT accounts_record_problem CHECK (problem ~ '^[a-z][a-z_]{0,39}$'),
  -- The package's own words for what is wrong, which may repeat a name.
  problem_detail text
    CONSTRAINT accounts_record_problem_detail_length CHECK (char_length(problem_detail) BETWEEN 1 AND 500)
    CONSTRAINT accounts_record_problem_detail_text CHECK (problem_detail !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  attempts integer NOT NULL DEFAULT 0
    CONSTRAINT accounts_record_attempts CHECK (attempts BETWEEN 0 AND 10000),
  external_id text
    CONSTRAINT accounts_record_external CHECK (external_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  -- Where the package says it stands, as last asked. Never acted on.
  ledger_status text
    CONSTRAINT accounts_record_ledger_status CHECK (ledger_status IN
      ('draft', 'awaiting_approval', 'approved', 'paid', 'reconciled', 'voided', 'missing')),
  ledger_paid_on date,
  sent_at timestamptz,
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT accounts_record_once UNIQUE (tenant_id, link_id, kind, source_id, turn),
  CONSTRAINT accounts_record_number_once UNIQUE (tenant_id, link_id, number),
  CONSTRAINT accounts_record_sent CHECK (
    (status = 'sent') = (external_id IS NOT NULL) AND (status = 'sent') = (sent_at IS NOT NULL)
    AND (status = 'sent' OR ledger_status IS NULL)
    AND (status = 'failed') = (problem IS NOT NULL)
    AND (status = 'left_out' OR reason = '') AND (status <> 'left_out' OR reason <> '')
    AND (status = 'left_out' OR jsonb_array_length(lines) > 0)),
  FOREIGN KEY (tenant_id, link_id) REFERENCES finance.accounts_link (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, party_id) REFERENCES party.party (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, settles_id) REFERENCES finance.accounts_record (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX accounts_record_recent ON finance.accounts_record (tenant_id, link_id, dated DESC, id);
CREATE INDEX accounts_record_standing ON finance.accounts_record (tenant_id, link_id, status);
CREATE INDEX accounts_record_source ON finance.accounts_record (tenant_id, source_id);
CREATE INDEX accounts_record_party ON finance.accounts_record (tenant_id, party_id)
  WHERE party_id IS NOT NULL;
CREATE INDEX accounts_record_settles ON finance.accounts_record (tenant_id, settles_id)
  WHERE settles_id IS NOT NULL;
CREATE INDEX accounts_record_created_by ON finance.accounts_record (tenant_id, created_by);
SELECT app.enable_tenant_rls('finance.accounts_record');
CREATE TRIGGER set_created_at BEFORE INSERT ON finance.accounts_record
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON finance.accounts_record
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- Erased is final (ADR 0027): a record made after its payee was erased names
-- nobody, and one already made takes no more words about them.
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF party_id
  ON finance.accounts_record
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('party_id');
CREATE TRIGGER refuse_erased_words BEFORE UPDATE OF problem_detail
  ON finance.accounts_record
  FOR EACH ROW WHEN (NEW.problem_detail IS NOT NULL)
  EXECUTE FUNCTION party.refuse_erased_party('party_id');

-- What was agreed is fixed once it is sent. Before that a failed record may
-- be put right and tried again. Only a record the package never took goes.
CREATE FUNCTION finance.check_accounts_record_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('waiting', 'sent') THEN
      RAISE EXCEPTION 'A record that was sent, or is on its way, stays.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_kept';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.link_id, NEW.kind, NEW.source_id, NEW.turn, NEW.number,
      NEW.created_at, NEW.created_by)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.link_id, OLD.kind, OLD.source_id, OLD.turn, OLD.number,
      OLD.created_at, OLD.created_by) THEN
    RAISE EXCEPTION 'A record keeps what it is for.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_fixed';
  END IF;
  IF OLD.status = 'sent'
     AND (NEW.status, NEW.external_id, NEW.sent_at, NEW.dated, NEW.due_on, NEW.amount_minor,
          NEW.currency, NEW.down, NEW.lines, NEW.settles_id)
         IS DISTINCT FROM
         (OLD.status, OLD.external_id, OLD.sent_at, OLD.dated, OLD.due_on, OLD.amount_minor,
          OLD.currency, OLD.down, OLD.lines, OLD.settles_id) THEN
    RAISE EXCEPTION 'A record that was sent keeps what was sent.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'accounts_record_sent_fixed';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_accounts_record_change BEFORE UPDATE OR DELETE ON finance.accounts_record
  FOR EACH ROW EXECUTE FUNCTION finance.check_accounts_record_change();
GRANT SELECT, DELETE,
      INSERT (tenant_id, link_id, kind, source_id, turn, party_id, number, dated, due_on,
              amount_minor, currency, down, detail, path, lines, settles_id, status, reason,
              created_by),
      UPDATE (status, problem, problem_detail, dated, due_on, amount_minor, down, detail, lines,
              settles_id)
   ON finance.accounts_record TO app_api;
GRANT SELECT,
      UPDATE (status, problem, problem_detail, attempts, external_id, ledger_status,
              ledger_paid_on, sent_at, checked_at)
   ON finance.accounts_record TO app_worker;

SELECT pgboss.create_queue('platform.finance_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.finance_fan_out',
  '{"policy": "standard", "deadLetter": "platform.finance_fan_out.dead"}');
SELECT pgboss.create_queue('finance.accounts_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('finance.accounts_scan',
  '{"policy": "standard", "deadLetter": "finance.accounts_scan.dead"}');
SELECT pgboss.create_queue('finance.accounts_work.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('finance.accounts_work',
  '{"policy": "standard", "deadLetter": "finance.accounts_work.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.finance_fan_out.dead', 'platform'), ('platform.finance_fan_out', 'platform'),
         ('finance.accounts_scan.dead', 'tenant'), ('finance.accounts_scan', 'tenant'),
         ('finance.accounts_work.dead', 'tenant'), ('finance.accounts_work', 'tenant');
