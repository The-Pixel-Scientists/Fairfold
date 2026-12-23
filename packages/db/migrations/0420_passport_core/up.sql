-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0420, up: the Organisation Profile (issue 364, ADR 0084), as the
-- organisation it describes keeps it: its details, its people, its
-- documents with every version of each, its yearly figures and evidence of
-- its bank account. Lists and caps copy the contracts in
-- modules/passport/src/contracts; test/passport/contracts.test.ts reads them
-- back. Sharing with a funder comes in the next migration.
--
-- A profile is ordinary data of the organisation's own workspace, so every
-- table is a tenant table under app.enable_tenant_rls(), with column grants
-- and one profile in each tenant. A person in it is a person in the shared
-- record, so their name has one home, and subject access, a merge and
-- erasure find them.
--
-- A document's versions are never changed or deleted: a newer policy is a
-- new version beside the old one. Full bank details are never held here: a
-- bank account is a name, a bank, four digits and a document.

CREATE SCHEMA passport AUTHORIZATION migrator;
GRANT USAGE ON SCHEMA passport TO app_api, app_worker;

-- The organisation's own words for its documents. code names one of the
-- kinds Fairfold knows, so a funder that asks for it by that code is matched
-- to it whatever it is called here. A kind that is needed counts towards how
-- complete the profile is. A kind in use is archived, not deleted.
CREATE TABLE passport.document_kind (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text CHECK (code ~ '^[a-z][a-z_]{1,39}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100)
    CONSTRAINT document_kind_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  guidance text CHECK (char_length(guidance) BETWEEN 1 AND 500)
    CONSTRAINT document_kind_guidance_text CHECK (guidance !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  needed boolean NOT NULL DEFAULT false,
  -- How long a version lasts when it has no date of its own, and how long before its end to remind.
  lasts_months smallint CHECK (lasts_months BETWEEN 1 AND 120),
  remind_days smallint NOT NULL DEFAULT 30 CHECK (remind_days BETWEEN 1 AND 365),
  position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 999),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('passport.document_kind');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.document_kind
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.document_kind
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON passport.document_kind AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT,
      INSERT (tenant_id, code, name, guidance, needed, lasts_months, remind_days, position,
              created_by, updated_by),
      UPDATE (name, guidance, needed, lasts_months, remind_days, position, archived_at, updated_by)
   ON passport.document_kind TO app_api;
GRANT SELECT ON passport.document_kind TO app_worker;

-- What the organisation is: one row for the workspace.
CREATE TABLE passport.profile (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT profile_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  other_name text CHECK (char_length(other_name) BETWEEN 1 AND 200)
    CONSTRAINT profile_other_name_text CHECK (other_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  legal_form text CHECK (char_length(legal_form) BETWEEN 1 AND 100)
    CONSTRAINT profile_legal_form_text CHECK (legal_form !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  charity_number text CHECK (char_length(charity_number) BETWEEN 1 AND 20)
    CONSTRAINT profile_charity_number_text CHECK (charity_number !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  company_number text CHECK (char_length(company_number) BETWEEN 1 AND 20)
    CONSTRAINT profile_company_number_text CHECK (company_number !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  founded_on date,
  purpose text CHECK (char_length(purpose) BETWEEN 1 AND 2000)
    CONSTRAINT profile_purpose_text CHECK (purpose !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  activities text CHECK (char_length(activities) BETWEEN 1 AND 4000)
    CONSTRAINT profile_activities_text CHECK (activities !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  beneficiaries text CHECK (char_length(beneficiaries) BETWEEN 1 AND 2000)
    CONSTRAINT profile_beneficiaries_text CHECK (beneficiaries !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  works_in text CHECK (char_length(works_in) BETWEEN 1 AND 500)
    CONSTRAINT profile_works_in_text CHECK (works_in !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  email text CHECK (char_length(email) BETWEEN 3 AND 254 AND email ~ '^[^[:space:]@]+@[^[:space:]@]+$'),
  phone text CHECK (char_length(phone) BETWEEN 1 AND 40)
    CONSTRAINT profile_phone_text CHECK (phone !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  website text CHECK (char_length(website) BETWEEN 1 AND 300)
    CONSTRAINT profile_website_text CHECK (website !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  address_line1 text CHECK (char_length(address_line1) BETWEEN 1 AND 100)
    CONSTRAINT profile_address_line1_text CHECK (address_line1 !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  address_line2 text CHECK (char_length(address_line2) BETWEEN 1 AND 100)
    CONSTRAINT profile_address_line2_text CHECK (address_line2 !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  address_town text CHECK (char_length(address_town) BETWEEN 1 AND 60)
    CONSTRAINT profile_address_town_text CHECK (address_town !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  address_postcode text CHECK (char_length(address_postcode) BETWEEN 1 AND 12)
    CONSTRAINT profile_address_postcode_text CHECK (address_postcode !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  address_country_code text NOT NULL DEFAULT 'GB' CHECK (address_country_code ~ '^[A-Z]{2}$'),
  -- When somebody last said the whole profile is right, and who.
  confirmed_at timestamptz,
  confirmed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id),
  CONSTRAINT profile_confirmed CHECK ((confirmed_at IS NULL) = (confirmed_by IS NULL)),
  FOREIGN KEY (tenant_id, confirmed_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('passport.profile');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.profile
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.profile
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON passport.profile AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT,
      INSERT (tenant_id, name, other_name, legal_form, charity_number, company_number, founded_on,
              purpose, activities, beneficiaries, works_in, email, phone, website, address_line1,
              address_line2, address_town, address_postcode, address_country_code, created_by,
              updated_by),
      UPDATE (name, other_name, legal_form, charity_number, company_number, founded_on, purpose,
              activities, beneficiaries, works_in, email, phone, website, address_line1,
              address_line2, address_town, address_postcode, address_country_code, confirmed_at,
              confirmed_by, updated_by)
   ON passport.profile TO app_api;
GRANT SELECT ON passport.profile TO app_worker;

-- A question of the organisation's own and its answer, such as a rating or a
-- membership a funder often asks for.
CREATE TABLE passport.extra_detail (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 150)
    CONSTRAINT extra_detail_label_text CHECK (label !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  answer text CHECK (char_length(answer) BETWEEN 1 AND 4000)
    CONSTRAINT extra_detail_answer_text CHECK (answer !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 999),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX extra_detail_label ON passport.extra_detail (tenant_id, lower(label));
SELECT app.enable_tenant_rls('passport.extra_detail');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.extra_detail
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.extra_detail
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, label, answer, position, created_by, updated_by),
      UPDATE (label, answer, position, updated_by)
   ON passport.extra_detail TO app_api;
GRANT SELECT ON passport.extra_detail TO app_worker;

-- Somebody who runs or speaks for the organisation. role is its own word.
CREATE TABLE passport.profile_person (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL,
  role text NOT NULL CHECK (char_length(role) BETWEEN 1 AND 100)
    CONSTRAINT profile_person_role_text CHECK (role !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  is_trustee boolean NOT NULL DEFAULT false,
  is_main_contact boolean NOT NULL DEFAULT false,
  is_signatory boolean NOT NULL DEFAULT false,
  started_on date,
  ended_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT profile_person_term CHECK (ended_on >= started_on),
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX profile_person_open
  ON passport.profile_person (tenant_id, person_id) WHERE ended_on IS NULL;
CREATE UNIQUE INDEX profile_person_main_contact
  ON passport.profile_person (tenant_id) WHERE is_main_contact AND ended_on IS NULL;
CREATE INDEX profile_person_person ON passport.profile_person (tenant_id, person_id);
SELECT app.enable_tenant_rls('passport.profile_person');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.profile_person
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.profile_person
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id
  ON passport.profile_person
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, person_id, role, is_trustee, is_main_contact, is_signatory, started_on,
              ended_on, created_by, updated_by),
      UPDATE (person_id, role, is_trustee, is_main_contact, is_signatory, started_on, ended_on,
              updated_by)
   ON passport.profile_person TO app_api;
GRANT SELECT ON passport.profile_person TO app_worker;

-- A document the organisation keeps, such as its safeguarding policy.
CREATE TABLE passport.document (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT document_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, kind_id) REFERENCES passport.document_kind (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX document_kind_id ON passport.document (tenant_id, kind_id);
SELECT app.enable_tenant_rls('passport.document');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.document
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.document
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON passport.document AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT,
      INSERT (tenant_id, kind_id, title, created_by, updated_by),
      UPDATE (kind_id, title, archived_at, updated_by)
   ON passport.document TO app_api;
GRANT SELECT ON passport.document TO app_worker;

-- A version links its clean file when it is added (ADR 0030, "One file, one
-- link"). It is never deleted, so the file is never released.
CREATE FUNCTION passport.link_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM app.link_file(NEW.file_id);
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION passport.link_file() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION passport.link_file() TO app_api;

-- One version of a document. Its file, number and dates stay as they were
-- given; only the date it runs out can be put right. The newest is the one in use.
CREATE TABLE passport.document_version (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  number smallint NOT NULL CHECK (number BETWEEN 1 AND 999),
  file_id uuid NOT NULL,
  approved_on date,
  expires_on date,
  note text CHECK (char_length(note) BETWEEN 1 AND 500)
    CONSTRAINT document_version_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, document_id, number),
  UNIQUE (tenant_id, file_id),
  CONSTRAINT document_version_dates CHECK (expires_on >= approved_on),
  FOREIGN KEY (tenant_id, document_id) REFERENCES passport.document (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX document_version_expiry ON passport.document_version (tenant_id, expires_on)
  WHERE expires_on IS NOT NULL;
SELECT app.enable_tenant_rls('passport.document_version');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.document_version
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.document_version
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER link_file AFTER INSERT ON passport.document_version
  FOR EACH ROW EXECUTE FUNCTION passport.link_file();
CREATE POLICY deny_delete ON passport.document_version AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT,
      INSERT (tenant_id, document_id, number, file_id, approved_on, expires_on, note, created_by,
              updated_by),
      UPDATE (expires_on, updated_by)
   ON passport.document_version TO app_api;
GRANT SELECT ON passport.document_version TO app_worker;

-- One financial year's figures, in minor units of its currency.
CREATE TABLE passport.profile_year (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ended_on date NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  income_minor bigint NOT NULL CHECK (income_minor BETWEEN 0 AND 9007199254740991),
  spending_minor bigint NOT NULL CHECK (spending_minor BETWEEN 0 AND 9007199254740991),
  reserves_minor bigint CHECK (reserves_minor BETWEEN -9007199254740991 AND 9007199254740991),
  employees integer CHECK (employees BETWEEN 0 AND 1000000),
  volunteers integer CHECK (volunteers BETWEEN 0 AND 10000000),
  accounts_checked text NOT NULL DEFAULT 'not_checked'
    CHECK (accounts_checked IN ('audited', 'examined', 'not_checked')),
  document_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, ended_on),
  FOREIGN KEY (tenant_id, document_id) REFERENCES passport.document (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX profile_year_document ON passport.profile_year (tenant_id, document_id);
SELECT app.enable_tenant_rls('passport.profile_year');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.profile_year
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.profile_year
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, ended_on, currency, income_minor, spending_minor, reserves_minor,
              employees, volunteers, accounts_checked, document_id, created_by, updated_by),
      UPDATE (ended_on, currency, income_minor, spending_minor, reserves_minor, employees,
              volunteers, accounts_checked, document_id, updated_by)
   ON passport.profile_year TO app_api;
GRANT SELECT ON passport.profile_year TO app_worker;

-- Evidence of a bank account, never the account itself: the name on it, the
-- bank, the last four digits and a document such as a statement.
CREATE TABLE passport.bank_evidence (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_name text NOT NULL CHECK (char_length(account_name) BETWEEN 1 AND 140)
    CONSTRAINT bank_evidence_account_name_text CHECK (account_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  bank_name text NOT NULL CHECK (char_length(bank_name) BETWEEN 1 AND 100)
    CONSTRAINT bank_evidence_bank_name_text CHECK (bank_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  last_four text NOT NULL CHECK (last_four ~ '^[0-9]{4}$'),
  document_id uuid,
  closed_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, document_id) REFERENCES passport.document (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX bank_evidence_document ON passport.bank_evidence (tenant_id, document_id);
SELECT app.enable_tenant_rls('passport.bank_evidence');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.bank_evidence
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.bank_evidence
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, account_name, bank_name, last_four, document_id, created_by, updated_by),
      UPDATE (account_name, bank_name, last_four, document_id, closed_on, updated_by)
   ON passport.bank_evidence TO app_api;
GRANT SELECT ON passport.bank_evidence TO app_worker;

-- An emailed reminder that a document is running out or has. A row is kept
-- for each version, kind, date and member, so a repeat scan writes nothing
-- new, and a version whose date moves is reminded again about the new one.
CREATE TABLE passport.document_reminder (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('running_out', 'run_out')),
  expires_on date NOT NULL,
  recipient_membership_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  outcome_code text CHECK (outcome_code IN
    ('replaced', 'date_moved', 'no_recipient', 'delivery_failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, version_id, kind, expires_on, recipient_membership_id),
  CONSTRAINT document_reminder_outcome CHECK (
    (status IN ('pending', 'sent')) = (outcome_code IS NULL)),
  FOREIGN KEY (tenant_id, version_id) REFERENCES passport.document_version (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, recipient_membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX document_reminder_recipient
  ON passport.document_reminder (tenant_id, recipient_membership_id);
SELECT app.enable_tenant_rls('passport.document_reminder');
CREATE TRIGGER set_created_at BEFORE INSERT ON passport.document_reminder
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON passport.document_reminder
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON passport.document_reminder AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
GRANT SELECT, INSERT (tenant_id, version_id, kind, expires_on, recipient_membership_id),
      UPDATE (status, outcome_code)
   ON passport.document_reminder TO app_worker;

SELECT pgboss.create_queue('platform.passport_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.passport_fan_out',
  '{"policy": "standard", "deadLetter": "platform.passport_fan_out.dead"}');
SELECT pgboss.create_queue('passport.document_reminder_scan.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('passport.document_reminder_scan',
  '{"policy": "standard", "deadLetter": "passport.document_reminder_scan.dead"}');
SELECT pgboss.create_queue('passport.document_reminder_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('passport.document_reminder_send',
  '{"policy": "exclusive", "deadLetter": "passport.document_reminder_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.passport_fan_out.dead', 'platform'), ('platform.passport_fan_out', 'platform'),
         ('passport.document_reminder_scan.dead', 'tenant'),
         ('passport.document_reminder_scan', 'tenant'),
         ('passport.document_reminder_send.dead', 'tenant'),
         ('passport.document_reminder_send', 'tenant');
