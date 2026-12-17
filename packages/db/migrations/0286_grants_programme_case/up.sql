-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0286, up: the case for a programme (#208).
--
-- Before any round opens, a programme carries its case: the need it meets,
-- how it fits the funder's strategy, the outcomes it seeks and how they
-- will be measured, its risks, its sponsor and budget holder (members of
-- staff), its total budget in pence, and whether it is grant-making or the
-- funder's own direct charitable activity (words each funder sets). The
-- case goes through the approval engine (ADR 0038): the row names its
-- request, and the request says where approval stands. A case may also
-- name the board decision that approved it, from Governance.
--
-- One case per programme. The case is about the funder's own work, not a
-- person, so nothing in it is personal. Changing an approved case sends it
-- back to draft: the server clears its request, so it is approved again.

CREATE TABLE grants.programme_case (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  programme_id uuid NOT NULL,
  activity text NOT NULL DEFAULT 'grant_making'
    CHECK (activity IN ('grant_making', 'direct_charitable')),
  need text NOT NULL DEFAULT '' CHECK (char_length(need) <= 5000)
    CONSTRAINT programme_case_need_text CHECK (need !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  strategic_fit text NOT NULL DEFAULT '' CHECK (char_length(strategic_fit) <= 5000)
    CONSTRAINT programme_case_strategic_fit_text CHECK (strategic_fit !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  outcomes text NOT NULL DEFAULT '' CHECK (char_length(outcomes) <= 5000)
    CONSTRAINT programme_case_outcomes_text CHECK (outcomes !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  indicators text NOT NULL DEFAULT '' CHECK (char_length(indicators) <= 5000)
    CONSTRAINT programme_case_indicators_text CHECK (indicators !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  risks text NOT NULL DEFAULT '' CHECK (char_length(risks) <= 5000)
    CONSTRAINT programme_case_risks_text CHECK (risks !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  sponsor_id uuid,
  budget_holder_id uuid,
  budget_minor bigint CHECK (budget_minor BETWEEN 0 AND 100000000000),
  approval_request_id uuid,
  definition_key text NOT NULL DEFAULT 'grants.programme_case'
    CONSTRAINT programme_case_approval_key CHECK (definition_key = 'grants.programme_case'),
  step_id text NOT NULL DEFAULT 'approve_programme_case'
    CONSTRAINT programme_case_approval_step CHECK (step_id = 'approve_programme_case'),
  board_decision_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, programme_id),
  UNIQUE (tenant_id, approval_request_id),
  FOREIGN KEY (tenant_id, programme_id) REFERENCES grants.programme (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, sponsor_id) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, budget_holder_id) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, board_decision_id) REFERENCES governance.decision_record (tenant_id, id)
    ON DELETE SET NULL (board_decision_id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX programme_case_sponsor ON grants.programme_case (tenant_id, sponsor_id)
  WHERE sponsor_id IS NOT NULL;
CREATE INDEX programme_case_budget_holder ON grants.programme_case (tenant_id, budget_holder_id)
  WHERE budget_holder_id IS NOT NULL;
CREATE INDEX programme_case_board_decision ON grants.programme_case (tenant_id, board_decision_id)
  WHERE board_decision_id IS NOT NULL;
CREATE INDEX programme_case_created_by ON grants.programme_case (tenant_id, created_by);
CREATE INDEX programme_case_updated_by ON grants.programme_case (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.programme_case');
SELECT app.deny_command('grants.programme_case', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.programme_case
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.programme_case
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT,
      INSERT (tenant_id, programme_id, activity, need, strategic_fit, outcomes, indicators, risks,
              sponsor_id, budget_holder_id, budget_minor, board_decision_id, created_by,
              updated_by),
      UPDATE (activity, need, strategic_fit, outcomes, indicators, risks, sponsor_id,
              budget_holder_id, budget_minor, approval_request_id, board_decision_id, updated_by)
   ON grants.programme_case TO app_api;
