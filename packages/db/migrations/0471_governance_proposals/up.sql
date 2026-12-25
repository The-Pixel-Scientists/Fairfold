-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0471, up: a group decides something between its meetings
-- (ADR 0091). Until now a decision outside a meeting was settled by email and
-- typed in afterwards. Staff now put a proposal to the group with a day to
-- answer by, the trustees answer in the portal, and staff record what came of
-- it as a decision with those answers as its votes.
--
-- Lists and caps copy the contracts in
-- modules/governance/src/contracts/proposals.ts;
-- test/governance/contracts.test.ts reads them back.

-- What a group is asked to decide. A decided proposal names the decision it
-- became. Its wording is changed only until somebody has answered, which the
-- server checks. reminded_on is the last day members were reminded, so they
-- are reminded once a day at most.
CREATE TABLE governance.proposal (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200)
    CONSTRAINT proposal_title_text CHECK (title !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 10000)
    CONSTRAINT proposal_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  closes_on date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'decided', 'withdrawn')),
  decision_id uuid,
  reminded_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT proposal_decided CHECK ((status = 'decided') = (decision_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, board_id) REFERENCES governance.board (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decision_id) REFERENCES governance.decision_record (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX proposal_board ON governance.proposal (tenant_id, board_id, closes_on DESC);
CREATE UNIQUE INDEX proposal_decision ON governance.proposal (tenant_id, decision_id)
  WHERE decision_id IS NOT NULL;
CREATE INDEX proposal_created_by ON governance.proposal (tenant_id, created_by);
CREATE INDEX proposal_updated_by ON governance.proposal (tenant_id, updated_by);
SELECT app.enable_tenant_rls('governance.proposal');
SELECT app.deny_command('governance.proposal', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.proposal
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.proposal
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, board_id, title, body, closes_on, created_by, updated_by),
      UPDATE (title, body, closes_on, status, decision_id, reminded_on, updated_by)
   ON governance.proposal TO app_api;
-- The worker writes to members about it.
GRANT SELECT ON governance.proposal TO app_worker;
GRANT SELECT (tenant_id, id, name, archived_at) ON governance.board TO app_worker;

-- An answer and a comment belong to a proposal that is still open. Reads it
-- as the caller, holding it until the answer is in. A change of person_id,
-- which only a merge makes, passes.
CREATE FUNCTION governance.refuse_settled_proposal()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  state text;
BEGIN
  SELECT p.status INTO state FROM governance.proposal p
   WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.proposal_id
     FOR SHARE;
  IF state <> 'open' THEN
    RAISE EXCEPTION 'A proposal that is decided or withdrawn takes no more answers.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

-- One organisation a proposal is about, as a decision has them. Answers are
-- checked against the interests members have declared in it.
CREATE TABLE governance.proposal_subject (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, proposal_id, organisation_id),
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES governance.proposal (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, organisation_id) REFERENCES party.organisation (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX proposal_subject_organisation
  ON governance.proposal_subject (tenant_id, organisation_id);
SELECT app.enable_tenant_rls('governance.proposal_subject');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.proposal_subject
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_settled BEFORE INSERT ON governance.proposal_subject
  FOR EACH ROW EXECUTE FUNCTION governance.refuse_settled_proposal();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id
  ON governance.proposal_subject
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');
GRANT SELECT, DELETE, INSERT (tenant_id, proposal_id, organisation_id), UPDATE (organisation_id)
   ON governance.proposal_subject TO app_api;
GRANT SELECT ON governance.proposal_subject TO app_worker;

-- How one member answered, which they may change while the proposal is open.
-- It keeps the interest it was checked against, as a vote does.
CREATE TABLE governance.proposal_answer (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL,
  person_id uuid NOT NULL,
  choice text NOT NULL CHECK (choice IN ('for', 'against', 'abstained', 'recused')),
  conflict_interest_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT proposal_answer_once UNIQUE (tenant_id, proposal_id, person_id),
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES governance.proposal (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, conflict_interest_id)
    REFERENCES governance.declared_interest (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX proposal_answer_person ON governance.proposal_answer (tenant_id, person_id);
CREATE INDEX proposal_answer_interest
  ON governance.proposal_answer (tenant_id, conflict_interest_id)
  WHERE conflict_interest_id IS NOT NULL;
SELECT app.enable_tenant_rls('governance.proposal_answer');
SELECT app.deny_command('governance.proposal_answer', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.proposal_answer
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON governance.proposal_answer
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_settled BEFORE INSERT OR UPDATE OF choice ON governance.proposal_answer
  FOR EACH ROW EXECUTE FUNCTION governance.refuse_settled_proposal();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id, choice
  ON governance.proposal_answer
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
GRANT SELECT,
      INSERT (tenant_id, proposal_id, person_id, choice, conflict_interest_id),
      UPDATE (person_id, choice, conflict_interest_id)
   ON governance.proposal_answer TO app_api;
GRANT SELECT ON governance.proposal_answer TO app_worker;

-- What somebody said about a proposal. A member of the group is named by
-- their person, and staff by the account that wrote it. It is never edited;
-- erasing the person clears what they said.
CREATE TABLE governance.proposal_comment (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL,
  person_id uuid,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000)
    CONSTRAINT proposal_comment_body_text CHECK (body !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES governance.proposal (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX proposal_comment_proposal
  ON governance.proposal_comment (tenant_id, proposal_id, created_at);
CREATE INDEX proposal_comment_person ON governance.proposal_comment (tenant_id, person_id)
  WHERE person_id IS NOT NULL;
CREATE INDEX proposal_comment_created_by ON governance.proposal_comment (tenant_id, created_by);
SELECT app.enable_tenant_rls('governance.proposal_comment');
SELECT app.deny_command('governance.proposal_comment', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.proposal_comment
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_settled BEFORE INSERT ON governance.proposal_comment
  FOR EACH ROW EXECUTE FUNCTION governance.refuse_settled_proposal();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id
  ON governance.proposal_comment
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
CREATE TRIGGER keep_erased BEFORE UPDATE ON governance.proposal_comment
  FOR EACH ROW EXECUTE FUNCTION governance.keep_erased('person_id', '{"body": "erased"}');
-- person_id moves in a merge, and nothing else does.
GRANT SELECT, INSERT (tenant_id, proposal_id, person_id, body, created_by), UPDATE (person_id)
   ON governance.proposal_comment TO app_api;
GRANT SELECT, UPDATE (body) ON governance.proposal_comment TO app_worker;

-- One email to one member about one proposal: when it opens, or a reminder.
SELECT pgboss.create_queue('governance.proposal_email.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('governance.proposal_email',
  '{"policy": "exclusive", "deadLetter": "governance.proposal_email.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('governance.proposal_email.dead', 'tenant'), ('governance.proposal_email', 'tenant');
