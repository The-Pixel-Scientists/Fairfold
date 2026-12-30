-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0592, up: the standard terms of a programme's agreements (#736).
--
-- grants.programme_terms holds the words an agreement for one of the
-- programme's awards starts from. Staff change them for each award, and an
-- agreement keeps its own copy, so changing these changes no agreement
-- already written. A programme with no row, or with no words, starts an
-- agreement empty, as before.

CREATE TABLE grants.programme_terms (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  programme_id uuid NOT NULL,
  terms text NOT NULL DEFAULT ''
    CONSTRAINT programme_terms_terms_length CHECK (char_length(terms) <= 20000)
    CONSTRAINT programme_terms_terms_text CHECK (terms !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, programme_id),
  FOREIGN KEY (tenant_id, programme_id) REFERENCES grants.programme (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX programme_terms_created_by ON grants.programme_terms (tenant_id, created_by);
CREATE INDEX programme_terms_updated_by ON grants.programme_terms (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.programme_terms');
SELECT app.deny_command('grants.programme_terms', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.programme_terms
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.programme_terms
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, programme_id, terms, created_by, updated_by),
      UPDATE (terms, updated_by)
   ON grants.programme_terms TO app_api;
