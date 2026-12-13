-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0217, up: grantees report figures against their indicators.
--
-- A grantee whose award is released reports a figure for one of the
-- indicators its programme has a target for, over a period, with a note
-- and evidence files. Staff accept it, which records an impact.result
-- with the source monitoring_report and the figure's application, or send
-- a question back, which the grantee answers by changing the figure and
-- sending it again. An accepted figure never changes: a correction is
-- made to its result, which the figure names until staff remove it.
--
-- The application and programme are named by id alone, as results name
-- them (migration 0150): grants does not publish its keys (ADR 0016), so
-- the server checks both through grants' own server. The figure's
-- indicator, application, programme and period never change; app_api may
-- update only the figure, the note, the state, the question and the review.
--
-- Evidence files are linked when added and released when removed (ADR
-- 0030, "One file, one link"), and only while the figure is not accepted.

CREATE TABLE impact.reported_figure (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  framework_id uuid NOT NULL,
  indicator_id uuid NOT NULL,
  application_id uuid NOT NULL,
  programme_id uuid NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  value numeric(15, 2) NOT NULL CHECK (value BETWEEN 0 AND 1000000000000),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) BETWEEN 0 AND 2000)
    CONSTRAINT reported_figure_note_text CHECK (note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  state text NOT NULL DEFAULT 'submitted' CHECK (state IN ('submitted', 'queried', 'accepted')),
  question text NOT NULL DEFAULT '' CHECK (char_length(question) BETWEEN 0 AND 2000)
    CONSTRAINT reported_figure_question_text CHECK (question !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  result_id uuid,
  reported_by uuid NOT NULL,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, framework_id, id),
  UNIQUE (tenant_id, result_id),
  CONSTRAINT reported_figure_period CHECK (period_start <= period_end),
  CONSTRAINT reported_figure_queried CHECK (state <> 'queried' OR question <> ''),
  CONSTRAINT reported_figure_result CHECK (state = 'accepted' OR result_id IS NULL),
  CONSTRAINT reported_figure_reviewed
    CHECK ((state = 'submitted') = (reviewed_by IS NULL AND reviewed_at IS NULL)),
  FOREIGN KEY (tenant_id, framework_id, indicator_id)
    REFERENCES impact.indicator (tenant_id, framework_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, result_id)
    REFERENCES impact.result (tenant_id, id) ON DELETE SET NULL (result_id),
  FOREIGN KEY (tenant_id, reported_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, reviewed_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX reported_figure_framework
  ON impact.reported_figure (tenant_id, framework_id, state, period_end DESC);
CREATE INDEX reported_figure_application
  ON impact.reported_figure (tenant_id, application_id, period_end DESC);
CREATE INDEX reported_figure_indicator ON impact.reported_figure (tenant_id, indicator_id);
SELECT app.enable_tenant_rls('impact.reported_figure');
CREATE TRIGGER set_created_at BEFORE INSERT ON impact.reported_figure
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON impact.reported_figure
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER refuse_archived BEFORE INSERT OR UPDATE OR DELETE ON impact.reported_figure
  FOR EACH ROW EXECUTE FUNCTION impact.refuse_archived();
CREATE TRIGGER check_figures BEFORE INSERT OR UPDATE OF value ON impact.reported_figure
  FOR EACH ROW EXECUTE FUNCTION impact.check_figures('value');

-- An accepted figure stays as it was accepted: only its result may go,
-- when staff remove that result. Any other figure may be withdrawn.
CREATE FUNCTION impact.keep_accepted_figure()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.state = 'accepted' AND (
       TG_OP = 'DELETE'
       OR (NEW.value, NEW.note, NEW.state, NEW.question, NEW.reviewed_by, NEW.reviewed_at)
          IS DISTINCT FROM
          (OLD.value, OLD.note, OLD.state, OLD.question, OLD.reviewed_by, OLD.reviewed_at)
       OR NEW.result_id IS NOT NULL AND NEW.result_id IS DISTINCT FROM OLD.result_id)
  THEN
    RAISE EXCEPTION 'An accepted figure never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_accepted BEFORE UPDATE OR DELETE ON impact.reported_figure
  FOR EACH ROW EXECUTE FUNCTION impact.keep_accepted_figure();

GRANT SELECT, DELETE,
      INSERT (tenant_id, framework_id, indicator_id, application_id, programme_id,
              period_start, period_end, value, note, reported_by),
      UPDATE (value, note, state, question, result_id, reviewed_by, reviewed_at)
   ON impact.reported_figure TO app_api;

-- A figure's evidence: files the grantee uploaded with it. framework_id
-- copies the figure's, so the archive rule reaches it. Withdrawing a
-- figure takes its evidence with it, releasing each file.
CREATE TABLE impact.reported_figure_evidence (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  framework_id uuid NOT NULL,
  figure_id uuid NOT NULL,
  file_id uuid NOT NULL,
  added_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_id),
  FOREIGN KEY (tenant_id, framework_id, figure_id)
    REFERENCES impact.reported_figure (tenant_id, framework_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, added_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX reported_figure_evidence_figure
  ON impact.reported_figure_evidence (tenant_id, figure_id);
SELECT app.enable_tenant_rls('impact.reported_figure_evidence');
CREATE TRIGGER set_created_at BEFORE INSERT ON impact.reported_figure_evidence
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
SELECT app.deny_command('impact.reported_figure_evidence', 'UPDATE');

-- Evidence is added to or removed from a figure that is not accepted. A
-- figure being withdrawn is already gone when its evidence follows it, so
-- nothing is found to refuse.
CREATE FUNCTION impact.check_figure_evidence()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  link impact.reported_figure_evidence;
BEGIN
  IF TG_OP = 'DELETE' THEN link := OLD; ELSE link := NEW; END IF;
  PERFORM FROM impact.reported_figure f
    WHERE f.tenant_id = link.tenant_id AND f.id = link.figure_id AND f.state = 'accepted'
    FOR SHARE;
  IF FOUND THEN
    RAISE EXCEPTION 'An accepted figure''s evidence never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM app.link_file(link.file_id);
  ELSE
    PERFORM app.release_file(link.file_id);
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER check_evidence AFTER INSERT OR DELETE ON impact.reported_figure_evidence
  FOR EACH ROW EXECUTE FUNCTION impact.check_figure_evidence();

GRANT SELECT, DELETE, INSERT (tenant_id, framework_id, figure_id, file_id, added_by)
   ON impact.reported_figure_evidence TO app_api;
