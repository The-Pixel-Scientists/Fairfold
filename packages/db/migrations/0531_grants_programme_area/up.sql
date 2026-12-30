-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0531, up: where a programme funds, and checking which open
-- grants fit before sign-in (ADR 0116).
--
-- grants.programme_area says where a programme funds: in words, such as
-- "The North East of England", and as postcode areas (NE) or districts
-- (DH1). Both are for applicants to read. A programme with no row, or with
-- no postcodes, takes a place from anywhere as far as this check goes.
--
-- grants.public_round_checks(slug) gives what a visitor's browser needs to
-- say which open rounds fit: whether a round takes organisations or
-- individuals, where its programme funds, and the eligibility questions of
-- its application form that every applicant is asked, each with its answers
-- and which of them stop the applicant. It starts from
-- grants.public_open_rounds(slug), so it can only ever name a round that
-- list shows. The visitor's answers are never sent anywhere, so nothing here
-- stores or receives one.

CREATE TABLE grants.programme_area (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  programme_id uuid NOT NULL,
  words text NOT NULL DEFAULT '' CHECK (char_length(words) <= 200)
    CONSTRAINT programme_area_words_text CHECK (words !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  postcodes text[] NOT NULL DEFAULT '{}'
    CONSTRAINT programme_area_postcodes_size CHECK (cardinality(postcodes) <= 200)
    CONSTRAINT programme_area_postcodes_form CHECK (
      array_position(postcodes, '') IS NULL
      AND array_to_string(postcodes, ' ', '?')
            ~ '^([A-Z]{1,2}([0-9][0-9A-Z]?)?( [A-Z]{1,2}([0-9][0-9A-Z]?)?)*)?$'),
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
CREATE INDEX programme_area_created_by ON grants.programme_area (tenant_id, created_by);
CREATE INDEX programme_area_updated_by ON grants.programme_area (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.programme_area');
SELECT app.deny_command('grants.programme_area', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.programme_area
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.programme_area
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, programme_id, words, postcodes, created_by, updated_by),
      UPDATE (words, postcodes, updated_by)
   ON grants.programme_area TO app_api;

-- What the owner of grants.public_open_rounds() may read, and no more. Every
-- right is listed in test/catalogue/grants.ts.
GRANT SELECT (applicants) ON grants.round_entry TO owner_grants_public_open_rounds;
GRANT SELECT (tenant_id, programme_id, words, postcodes) ON grants.programme_area
   TO owner_grants_public_open_rounds;
CREATE POLICY public_open_rounds_select ON grants.programme_area FOR SELECT
  TO owner_grants_public_open_rounds USING (true);

-- Made as its owner, so its body is checked with its owner's rights (ADR 0023).
GRANT CREATE ON SCHEMA grants TO owner_grants_public_open_rounds;
SET LOCAL ROLE owner_grants_public_open_rounds;

CREATE FUNCTION grants.public_round_checks(slug text)
  RETURNS TABLE (
    round_id uuid,
    applicants text,
    area_words text,
    area_postcodes text[],
    questions jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT o.round_id,
         COALESCE(x.applicants, 'organisations'),
         COALESCE(w.words, ''),
         COALESCE(w.postcodes, '{}'::text[]),
         COALESCE((
           SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                    'label', pg_catalog.left(q.field ->> 'label', 500),
                    'explanation',
                    pg_catalog.left(q.field -> 'eligibility' ->> 'explanation', 1000),
                    'answers',
                    CASE q.field ->> 'type'
                      WHEN 'yes_no' THEN pg_catalog.jsonb_build_array(
                        pg_catalog.jsonb_build_object('label', 'Yes', 'stops',
                          q.field -> 'eligibility' -> 'stopWhen' = 'true'::jsonb),
                        pg_catalog.jsonb_build_object('label', 'No', 'stops',
                          q.field -> 'eligibility' -> 'stopWhen' = 'false'::jsonb))
                      ELSE (
                        SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                 'label', pg_catalog.left(c.choice ->> 'label', 200),
                                 'stops', pg_catalog.jsonb_exists(
                                   q.field -> 'eligibility' -> 'stopValues', c.choice ->> 'value'))
                                 ORDER BY c.position)
                          FROM pg_catalog.jsonb_array_elements(q.field -> 'options')
                            WITH ORDINALITY AS c (choice, position))
                    END)
                    ORDER BY q.position)
             FROM pg_catalog.jsonb_path_query(f.definition,
                    'lax $.sections[*] ? (!exists(@.conditions[*])).fields[*] ? (!exists(@.conditions[*]) && @.label.type() == "string" && @.label != "" && @.eligibility.explanation.type() == "string" && @.eligibility.explanation != "" && ((@.type == "yes_no" && @.eligibility.stopWhen.type() == "boolean") || (@.type == "single_choice" && exists(@.options[*].label) && exists(@.eligibility.stopValues[*]))))',
                    '{}', true) WITH ORDINALITY AS q (field, position)
            WHERE q.position <= 50), '[]'::jsonb)
    FROM grants.public_open_rounds(public_round_checks.slug)
           WITH ORDINALITY AS o (round_id, programme_title, programme_summary, round_title,
             opens_at, closes_at, timezone, award_min_minor, award_max_minor, currency,
             eligibility, position)
    JOIN grants.round AS r ON r.id = o.round_id
    LEFT JOIN grants.round_entry AS x ON x.tenant_id = r.tenant_id AND x.round_id = r.id
    LEFT JOIN grants.programme_area AS w
           ON w.tenant_id = r.tenant_id AND w.programme_id = r.programme_id
   CROSS JOIN LATERAL (
     SELECT v.definition
       FROM grants.form_version AS v
      WHERE v.tenant_id = r.tenant_id AND v.round_id = r.id AND v.status = 'published'
        AND v.id IS DISTINCT FROM r.monitoring_form_version_id
      ORDER BY v.version DESC
      LIMIT 1) AS f
   ORDER BY o.position;
END;

REVOKE ALL ON FUNCTION grants.public_round_checks(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grants.public_round_checks(text) TO app_api;
RESET ROLE;
REVOKE CREATE ON SCHEMA grants FROM owner_grants_public_open_rounds;
