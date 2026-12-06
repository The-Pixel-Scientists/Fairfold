-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0163, up: the governance schema (ADR 0016): boards and the
-- other groups that decide, their meetings and agendas, the decisions they
-- record, and the rules for who may approve what. Lists and caps copy the
-- contracts in modules/governance/src/contracts;
-- test/governance/contracts.test.ts reads them back.
--
-- No governance table names a party. A board's kind and a decision's
-- outcome are the tenant's own words, so no list of them is fixed here. A
-- delegation rule names who holds it by a role's code, a team or a board,
-- never by a person. Minutes and decisions are the group's record of its
-- business; the screens ask for them to be written without personal
-- details that are not needed.
--
-- Every table is a tenant table under app.enable_tenant_rls(), with column
-- grants. Times come from the database. Text is as line() and paragraphs()
-- leave it, with the same patterns as migration 0009. The migration writes
-- no audit event, and no trigger does: the server writes them with the
-- actor from the session (rule 4).

CREATE SCHEMA governance AUTHORIZATION migrator;
REVOKE ALL ON SCHEMA governance FROM PUBLIC;
GRANT USAGE ON SCHEMA governance TO app_api;

-- An archived board never changes. archived_at takes the database's time.
CREATE FUNCTION governance.keep_archived()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'An archived board never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.archived_at IS NOT NULL THEN
    NEW.archived_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

-- A board, a committee or any other group that meets and decides. kind is
-- the tenant's own word for it, and parent_id is the group it reports to.
CREATE TABLE governance.board (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200)
    CONSTRAINT board_name_text CHECK (name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  kind text NOT NULL DEFAULT 'Board' CHECK (char_length(kind) BETWEEN 1 AND 100)
    CONSTRAINT board_kind_text CHECK (kind !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  parent_id uuid,
  description text NOT NULL DEFAULT '' CHECK (char_length(description) BETWEEN 0 AND 2000)
    CONSTRAINT board_description_text CHECK (description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  quorum integer CHECK (quorum BETWEEN 1 AND 500),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT board_parent_other CHECK (parent_id <> id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES governance.board (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX board_name_unique ON governance.board (tenant_id, lower(name))
  WHERE archived_at IS NULL;
CREATE INDEX board_parent ON governance.board (tenant_id, parent_id);
SELECT app.enable_tenant_rls('governance.board');
SELECT app.deny_command('governance.board', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.board
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.board
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER keep_archived BEFORE UPDATE ON governance.board
  FOR EACH ROW EXECUTE FUNCTION governance.keep_archived();
GRANT SELECT,
      INSERT (tenant_id, name, kind, parent_id, description, quorum, created_by, updated_by),
      UPDATE (name, kind, parent_id, description, quorum, archived_at, updated_by)
   ON governance.board TO app_api;

-- Once a meeting's minutes are approved, the meeting never changes. The
-- approval takes the database's time.
CREATE FUNCTION governance.keep_approved()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.minutes_approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'A meeting with approved minutes never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.minutes_approved_at IS NOT NULL THEN
    NEW.minutes_approved_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

-- A meeting of a board, with its minutes. Minutes are approved only for a
-- meeting that was held and has minutes.
CREATE TABLE governance.meeting (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT meeting_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  held_on date NOT NULL,
  location text NOT NULL DEFAULT '' CHECK (char_length(location) BETWEEN 0 AND 200)
    CONSTRAINT meeting_location_text CHECK (location !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'held', 'cancelled')),
  minutes text NOT NULL DEFAULT '' CHECK (char_length(minutes) BETWEEN 0 AND 50000)
    CONSTRAINT meeting_minutes_text CHECK (minutes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  minutes_approved_at timestamptz,
  minutes_approved_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, board_id, id),
  CONSTRAINT meeting_approval CHECK ((minutes_approved_at IS NULL) = (minutes_approved_by IS NULL)),
  CONSTRAINT meeting_approved_minutes
    CHECK (minutes_approved_at IS NULL OR (status = 'held' AND minutes <> '')),
  FOREIGN KEY (tenant_id, board_id) REFERENCES governance.board (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, minutes_approved_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX meeting_board ON governance.meeting (tenant_id, board_id, held_on DESC);
SELECT app.enable_tenant_rls('governance.meeting');
SELECT app.deny_command('governance.meeting', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.meeting
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.meeting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER keep_approved BEFORE UPDATE ON governance.meeting
  FOR EACH ROW EXECUTE FUNCTION governance.keep_approved();
GRANT SELECT,
      INSERT (tenant_id, board_id, title, held_on, location, created_by, updated_by),
      UPDATE (title, held_on, location, status, minutes, minutes_approved_at,
              minutes_approved_by, updated_by)
   ON governance.meeting TO app_api;

-- Nothing is added to, changed in or removed from a meeting whose minutes
-- are approved. The row names its meeting in meeting_id; a row with none
-- passes. Reads the meeting as the caller, and locks it against a
-- concurrent approval.
CREATE FUNCTION governance.refuse_approved()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  changed record;
  approved timestamptz;
BEGIN
  IF TG_OP = 'DELETE' THEN changed := OLD; ELSE changed := NEW; END IF;
  IF changed.meeting_id IS NULL THEN
    RETURN changed;
  END IF;
  SELECT m.minutes_approved_at INTO approved
    FROM governance.meeting m
   WHERE m.tenant_id = changed.tenant_id AND m.id = changed.meeting_id
     FOR SHARE;
  IF approved IS NOT NULL THEN
    RAISE EXCEPTION 'A meeting with approved minutes never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN changed;
END
$function$;

-- One item of a meeting's agenda. The server replaces a meeting's items
-- together, so an item is added or removed, never changed.
CREATE TABLE governance.agenda_item (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 99),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT agenda_item_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) BETWEEN 0 AND 5000)
    CONSTRAINT agenda_item_notes_text CHECK (notes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, meeting_id, position),
  FOREIGN KEY (tenant_id, meeting_id) REFERENCES governance.meeting (tenant_id, id)
    ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('governance.agenda_item');
SELECT app.deny_command('governance.agenda_item', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.agenda_item
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_approved BEFORE INSERT OR DELETE ON governance.agenda_item
  FOR EACH ROW EXECUTE FUNCTION governance.refuse_approved();
GRANT SELECT, DELETE, INSERT (tenant_id, meeting_id, position, title, notes)
   ON governance.agenda_item TO app_api;

-- A decision a board made, at a meeting or outside one. outcome is the
-- tenant's own word for it. The votes are counts, all given or none. A
-- decision stays with its board and meeting.
CREATE TABLE governance.decision_record (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL,
  meeting_id uuid,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT decision_record_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) BETWEEN 0 AND 10000)
    CONSTRAINT decision_record_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  outcome text NOT NULL CHECK (char_length(outcome) BETWEEN 1 AND 100)
    CONSTRAINT decision_record_outcome_text CHECK (outcome !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  decided_on date NOT NULL,
  votes_for integer CHECK (votes_for BETWEEN 0 AND 500),
  votes_against integer CHECK (votes_against BETWEEN 0 AND 500),
  votes_abstained integer CHECK (votes_abstained BETWEEN 0 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT decision_record_votes
    CHECK (num_nulls(votes_for, votes_against, votes_abstained) IN (0, 3)),
  FOREIGN KEY (tenant_id, board_id) REFERENCES governance.board (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, board_id, meeting_id)
    REFERENCES governance.meeting (tenant_id, board_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX decision_record_board
  ON governance.decision_record (tenant_id, board_id, decided_on DESC);
CREATE INDEX decision_record_meeting ON governance.decision_record (tenant_id, meeting_id);
SELECT app.enable_tenant_rls('governance.decision_record');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.decision_record
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.decision_record
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_approved BEFORE INSERT OR UPDATE OR DELETE ON governance.decision_record
  FOR EACH ROW EXECUTE FUNCTION governance.refuse_approved();
GRANT SELECT, DELETE,
      INSERT (tenant_id, board_id, meeting_id, title, body, outcome, decided_on, votes_for,
              votes_against, votes_abstained, created_by, updated_by),
      UPDATE (title, body, outcome, decided_on, votes_for, votes_against, votes_abstained,
              updated_by)
   ON governance.decision_record TO app_api;

-- One line of the delegated authority matrix: who may approve a duty, up to
-- how much, and how many of them it takes. duty is the tenant's own words.
-- action, where set, ties the rule to an approval another tool asks about.
-- The holder is a role by its code, a team or a board, exactly the one
-- holder_kind names. A null ceiling means any amount. Amounts are in minor
-- units (ADR 0041).
CREATE TABLE governance.delegation_rule (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  duty text NOT NULL CHECK (char_length(duty) BETWEEN 1 AND 200)
    CONSTRAINT delegation_rule_duty_text CHECK (duty !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  action text CHECK (action IN ('award', 'payment', 'payment_details', 'variation')),
  ceiling_minor bigint CHECK (ceiling_minor BETWEEN 0 AND 100000000000),
  currency text NOT NULL DEFAULT 'GBP' CHECK (currency = 'GBP'),
  approvers integer NOT NULL DEFAULT 2 CHECK (approvers BETWEEN 1 AND 9),
  holder_kind text NOT NULL CHECK (holder_kind IN ('role', 'team', 'board')),
  holder_role text CHECK (holder_role ~ '^[a-z][a-z0-9_]{0,62}$'),
  holder_team_id uuid,
  holder_board_id uuid,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) BETWEEN 0 AND 1000)
    CONSTRAINT delegation_rule_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT delegation_rule_holder CHECK (
    (holder_kind = 'role') = (holder_role IS NOT NULL)
    AND (holder_kind = 'team') = (holder_team_id IS NOT NULL)
    AND (holder_kind = 'board') = (holder_board_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, holder_team_id) REFERENCES app.team (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, holder_board_id) REFERENCES governance.board (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX delegation_rule_action ON governance.delegation_rule (tenant_id, action);
SELECT app.enable_tenant_rls('governance.delegation_rule');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.delegation_rule
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.delegation_rule
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, DELETE,
      INSERT (tenant_id, duty, action, ceiling_minor, approvers, holder_kind, holder_role,
              holder_team_id, holder_board_id, note, created_by, updated_by),
      UPDATE (duty, action, ceiling_minor, approvers, holder_kind, holder_role, holder_team_id,
              holder_board_id, note, updated_by)
   ON governance.delegation_rule TO app_api;
