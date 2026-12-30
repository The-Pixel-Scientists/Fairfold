-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0503, up: what linking to Sage Intacct and QuickBooks Online
-- needs beyond Xero (ADR 0120).
--
-- - finance.accounts_link gains the user a client signs in as and the
--   journal its entries go in (Sage Intacct), whether it is a test company,
--   and for QuickBooks the sign-in a member gave: the company it opens and
--   its sealed tokens. QuickBooks replaces those tokens as they are used, so
--   the worker writes them back. The web server writes a sign-in and never
--   reads one.
-- - finance.accounts_item: a journal is one more thing to choose from, and
--   the worker may keep an option's code.
-- - finance.accounts_contact: a payee may be one record in the package as
--   someone who is paid and another as someone who pays.
-- - finance.accounts_record: in any package that takes journals alone, a
--   member may say that a difference was put right, not only in a file.

ALTER TABLE finance.accounts_link
  ADD COLUMN sign_in_as text
    CONSTRAINT accounts_link_sign_in_as CHECK (sign_in_as ~ '^[!-{}~]{1,100}@[A-Za-z0-9._-]{1,100}([|][!-~]{1,100})?$'),
  ADD COLUMN journal_id text
    CONSTRAINT accounts_link_journal CHECK (journal_id ~ '^[A-Za-z0-9 ._:/#-]{1,100}$'),
  ADD COLUMN test_company boolean NOT NULL DEFAULT false,
  ADD COLUMN company_id text
    CONSTRAINT accounts_link_company CHECK (company_id ~ '^[0-9]{1,30}$'),
  ADD COLUMN sealed_sign_in bytea
    CONSTRAINT accounts_link_sealed_sign_in CHECK (octet_length(sealed_sign_in) BETWEEN 29 AND 16384),
  ADD COLUMN sign_in_key_version integer
    CONSTRAINT accounts_link_sign_in_key CHECK (sign_in_key_version BETWEEN 1 AND 1000000),
  -- When the token in use runs out. Empty before the first, or where it was refused.
  ADD COLUMN sign_in_until timestamptz,
  ADD COLUMN signed_in_at timestamptz,
  ADD COLUMN signed_in_by uuid,
  ADD FOREIGN KEY (tenant_id, signed_in_by)
    REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT accounts_link_sign_in CHECK (
    (sealed_sign_in IS NULL) = (sign_in_key_version IS NULL)
    AND (signed_in_at IS NULL) = (signed_in_by IS NULL)
    AND (sealed_sign_in IS NULL OR (signed_in_at IS NOT NULL AND company_id IS NOT NULL))
    AND (sealed_sign_in IS NOT NULL OR sign_in_until IS NULL)
    AND (status <> 'ended' OR sealed_sign_in IS NULL));
CREATE INDEX accounts_link_signed_in_by ON finance.accounts_link (tenant_id, signed_in_by)
  WHERE signed_in_by IS NOT NULL;
GRANT SELECT (sign_in_as, journal_id, test_company, company_id, sign_in_key_version,
              sign_in_until, signed_in_at, signed_in_by),
      INSERT (sign_in_as, test_company),
      UPDATE (sign_in_as, journal_id, company_id, sealed_sign_in, sign_in_key_version,
              sign_in_until, signed_in_at, signed_in_by)
   ON finance.accounts_link TO app_api;
GRANT UPDATE (sealed_sign_in, sign_in_key_version, sign_in_until)
   ON finance.accounts_link TO app_worker;

ALTER TABLE finance.accounts_item
  DROP CONSTRAINT accounts_item_kind,
  ADD CONSTRAINT accounts_item_kind
    CHECK (kind IN ('account', 'bank', 'category', 'option', 'journal'));
GRANT INSERT (code) ON finance.accounts_item TO app_worker;

ALTER TABLE finance.accounts_contact
  ADD COLUMN side text NOT NULL DEFAULT 'payee'
    CONSTRAINT accounts_contact_side CHECK (side IN ('payee', 'payer')),
  DROP CONSTRAINT accounts_contact_once,
  ADD CONSTRAINT accounts_contact_once UNIQUE (tenant_id, link_id, party_id, side);
GRANT INSERT (side) ON finance.accounts_contact TO app_worker;

ALTER TABLE finance.accounts_record
  DROP CONSTRAINT accounts_record_put_right,
  ADD CONSTRAINT accounts_record_put_right CHECK (
    (put_right_at IS NULL) = (put_right_by IS NULL)
    AND (put_right_at IS NULL) = (put_right_for IS NULL)
    AND put_right_for IN ('gone_here', 'written_off_here', 'back_here', 'changed_here')
    AND (put_right_at IS NULL OR status = 'sent'));
