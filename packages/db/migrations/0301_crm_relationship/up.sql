-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0301, up: relationships with dates between people and
-- organisations (issue 204).
--
-- party.relationship knows one kind of link, a person who is a contact for
-- an organisation. A funder also needs to know who is a trustee, a member of
-- staff, an ambassador or an alumnus of an organisation, which organisations
-- are partners, which is part of which, and who belongs to a network, with
-- when each began and ended. crm.relationship records these links between a
-- person or an organisation (`from`) and an organisation (`to`).
--
-- Fairfold ships seven kinds, named in code so that a funder can rename them
-- through its wording settings; a funder adds its own in
-- crm.relationship_kind. A link names a shipped kind, or `custom` and one
-- of the funder's own. The shipped kinds say which kind of party may be at
-- the `from` end; the funder's own say so themselves.
--
-- A link is current from its start (or always, with none) until its end, if
-- it has one. The same two parties have at most one open link of a kind.
-- Nothing here names a person: ids, codes and dates only, and a kind's
-- label is configuration that must not name one.

CREATE TABLE crm.relationship_kind (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60)
    CONSTRAINT relationship_kind_label_text CHECK (label !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  from_kind text NOT NULL CHECK (from_kind IN ('person', 'organisation', 'any')),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX relationship_kind_label_once
  ON crm.relationship_kind (tenant_id, lower(label)) WHERE archived_at IS NULL;
SELECT app.enable_tenant_rls('crm.relationship_kind');
SELECT app.deny_command('crm.relationship_kind', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON crm.relationship_kind
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, label, from_kind, created_by, updated_by),
      UPDATE (label, archived_at, updated_by)
   ON crm.relationship_kind TO app_api;

CREATE TABLE crm.relationship (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('parent_organisation', 'partner', 'alumni', 'staff_member',
                                     'trustee', 'ambassador', 'network_member', 'custom')),
  custom_kind_id uuid,
  from_party_id uuid NOT NULL,
  from_kind text NOT NULL CHECK (from_kind IN ('person', 'organisation')),
  to_party_id uuid NOT NULL,
  to_kind text NOT NULL DEFAULT 'organisation' CHECK (to_kind = 'organisation'),
  starts_on date,
  ends_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT relationship_custom CHECK ((kind = 'custom') = (custom_kind_id IS NOT NULL)),
  CONSTRAINT relationship_from_kind CHECK (CASE kind
    WHEN 'parent_organisation' THEN from_kind = 'organisation'
    WHEN 'partner' THEN from_kind = 'organisation'
    WHEN 'network_member' THEN true
    WHEN 'custom' THEN true
    ELSE from_kind = 'person'
  END),
  CONSTRAINT relationship_distinct_parties CHECK (from_party_id <> to_party_id),
  CONSTRAINT relationship_dates CHECK (ends_on >= starts_on),
  FOREIGN KEY (tenant_id, custom_kind_id) REFERENCES crm.relationship_kind (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, from_party_id, from_kind) REFERENCES party.party (tenant_id, id, kind)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, to_party_id, to_kind) REFERENCES party.party (tenant_id, id, kind)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX relationship_open_once ON crm.relationship
  (tenant_id, kind, COALESCE(custom_kind_id, '00000000-0000-0000-0000-000000000000'::uuid),
   from_party_id, to_party_id)
  WHERE ends_on IS NULL;
CREATE INDEX relationship_from ON crm.relationship (tenant_id, from_party_id);
CREATE INDEX relationship_to ON crm.relationship (tenant_id, to_party_id);
SELECT app.enable_tenant_rls('crm.relationship');
SELECT app.deny_command('crm.relationship', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE UPDATE ON crm.relationship
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
-- A funder's own kind fits the party at the `from` end, and an archived
-- one takes no new links. Checked after row-level security has passed the
-- row, as the caller.
CREATE FUNCTION crm.check_relationship_kind()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.custom_kind_id IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM FROM crm.relationship_kind k
    WHERE k.tenant_id = NEW.tenant_id AND k.id = NEW.custom_kind_id
      AND (k.from_kind = 'any' OR k.from_kind = NEW.from_kind)
      AND (TG_OP = 'UPDATE' OR k.archived_at IS NULL);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This kind of relationship does not fit, or is archived.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER check_relationship_kind AFTER INSERT OR UPDATE OF custom_kind_id, from_kind
  ON crm.relationship FOR EACH ROW EXECUTE FUNCTION crm.check_relationship_kind();
GRANT SELECT,
      INSERT (tenant_id, kind, custom_kind_id, from_party_id, from_kind, to_party_id, to_kind,
              starts_on, ends_on, created_by, updated_by),
      UPDATE (from_party_id, to_party_id, starts_on, ends_on, updated_by)
   ON crm.relationship TO app_api;
-- A subject access request, which the worker answers, includes the links.
GRANT SELECT (tenant_id, id, kind, custom_kind_id, from_party_id, from_kind, to_party_id,
              to_kind, starts_on, ends_on, created_at, created_by, updated_at, updated_by)
   ON crm.relationship TO app_worker;

-- Segments may filter on a current relationship (as migration 0063, with
-- `relationship` added to the closed list of fields).
ALTER TABLE crm.segment DROP CONSTRAINT segment_definition_filters;
ALTER TABLE crm.segment ADD CONSTRAINT segment_definition_filters CHECK (
  jsonb_typeof(definition) = 'object'
  AND jsonb_array_length(jsonb_path_query_array(definition, '$.keyvalue()')) BETWEEN 1 AND 10
  AND NOT jsonb_path_exists(definition, 'strict $.keyvalue() ? (!(@.key like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$") || @.value.type() != "object")')
  AND NOT jsonb_path_exists(definition, 'strict $.* ? (@.type() == "object").keyvalue() ? (!(@.key like_regex "^(field|operator|value)$"))')
  AND NOT jsonb_path_exists(definition, 'lax $.* ? (@.field.type() != "string" || @.operator.type() != "string" || @.value.type() != "string" || !(@.field like_regex "^(kind|status|legal_form|identifier_scheme|list|contact_for|interaction_kind|last_interaction|relationship|created)$") || !(@.operator like_regex "^(eq|ne|has|lacks|has_verified|before|after)$"))'));
