-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0308: terms of office and attendance (#188).
--
-- A seat may say when its term of office ends: a date the member is expected
-- to stand down or be reappointed, distinct from ended_on, which records that
-- they did. The console warns as it comes near.
--
-- A meeting records who was there: for each person, present, sent apologies
-- or absent. A meeting's attendance is replaced whole when it is saved, as a
-- decision's votes are; person_id moves in a merge, so it may be updated.

ALTER TABLE governance.board_member
  ADD COLUMN term_ends_on date,
  ADD CONSTRAINT board_member_term_ends CHECK (term_ends_on >= started_on);
GRANT INSERT (term_ends_on), UPDATE (term_ends_on) ON governance.board_member TO app_api;

CREATE TABLE governance.meeting_attendance (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL,
  person_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('present', 'apologies', 'absent')),
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, meeting_id, person_id),
  FOREIGN KEY (tenant_id, meeting_id) REFERENCES governance.meeting (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX meeting_attendance_person ON governance.meeting_attendance (tenant_id, person_id);
SELECT app.enable_tenant_rls('governance.meeting_attendance');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.meeting_attendance
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id
  ON governance.meeting_attendance
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, meeting_id, person_id, status, recorded_by),
      UPDATE (person_id)
   ON governance.meeting_attendance TO app_api;
GRANT SELECT ON governance.meeting_attendance TO app_worker;
