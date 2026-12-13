-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0222, up: drafts an agent writes for the member it acts for
-- (issue #127, ADR 0048).
--
-- An agent may draft a note, an email or a summary. The draft waits for one
-- named person, the member whose connection wrote it, who reads it and then
-- uses it or discards it. A draft changes no other record and decides
-- nothing: an agent still cannot award, reject, release or pay. The draft's
-- words and its state are all the row holds; record_id says which record it
-- is about, where the agent named one, and is checked by no foreign key,
-- since a draft may be about a record of any module.
--
-- Only the member a draft waits for reads it, changes its state or sees it
-- listed: the server filters by membership as with a member's own
-- connections. The state moves once, from waiting to used or discarded, and
-- a draft's words never change after it is written.

CREATE TABLE connect.agent_draft (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('note', 'email', 'summary')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 20000),
  record_id uuid,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'used', 'discarded')),
  settled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_draft_settled_whole CHECK ((state = 'waiting') = (settled_at IS NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES connect.agent_connection (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX agent_draft_member ON connect.agent_draft (tenant_id, membership_id, created_at DESC);
SELECT app.enable_tenant_rls('connect.agent_draft');
SELECT app.deny_command('connect.agent_draft', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON connect.agent_draft
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- A draft is written for the member of the connection that wrote it, while
-- that connection is live, and it waits.
CREATE FUNCTION connect.check_agent_draft()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM connect.agent_connection c
       WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.connection_id
         AND c.membership_id = NEW.membership_id
         AND c.revoked_at IS NULL AND c.expires_at > pg_catalog.now()
    ) THEN
      RAISE EXCEPTION 'A draft is written only through a live connection, for its own member.'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.state := 'waiting';
    NEW.settled_at := NULL;
    RETURN NEW;
  END IF;
  IF OLD.state <> 'waiting' THEN
    RAISE EXCEPTION 'A draft that has been used or discarded stays as it is.'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.settled_at := pg_catalog.now();
  RETURN NEW;
END
$function$;

CREATE TRIGGER check_agent_draft BEFORE INSERT OR UPDATE ON connect.agent_draft
  FOR EACH ROW EXECUTE FUNCTION connect.check_agent_draft();

GRANT SELECT, INSERT (tenant_id, connection_id, membership_id, kind, title, body, record_id),
      UPDATE (state)
   ON connect.agent_draft TO app_api;
