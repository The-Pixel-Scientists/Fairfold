-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0547, up: what each score means, and a rubric that holds still
-- once it has been used (ADR 0128).
--
-- score_words holds one description for each score on a criterion's scale,
-- from the lowest up, so its length is the scale's. An empty one is a score
-- nobody has described, and an empty array a criterion with none. The API
-- holds each to 300 characters; the table bounds them together.
--
-- A review's weighted total is worked out from the rubric each time it is
-- read, so a new weight would have changed totals already given, and new words
-- would have changed what a score was given for. From the first score saved
-- at a stage, in a review submitted or not, its criteria keep their weights,
-- their scales and what each score means, and none is added or taken away. A
-- label, its guidance and the order can still change, for a spelling mistake.

ALTER TABLE grants.rubric_criterion
  ADD COLUMN score_words text[] NOT NULL DEFAULT '{}'
    CONSTRAINT rubric_criterion_score_words_size CHECK (
      cardinality(score_words) IN (0, scale_max - scale_min + 1)
      AND array_position(score_words, NULL) IS NULL
      AND char_length(array_to_string(score_words, '')) <= 3300)
    CONSTRAINT rubric_criterion_score_words_characters CHECK (
      array_to_string(score_words, chr(10)) !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]');
GRANT INSERT (score_words), UPDATE (score_words) ON grants.rubric_criterion TO app_api;

-- The API refuses this first, in words, holding the round's row so that no
-- score is saved meanwhile. This is for every other way in. Its
-- read runs under the caller's row-level security.
CREATE FUNCTION grants.check_rubric_unused()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  criterion grants.rubric_criterion := COALESCE(NEW, OLD);
BEGIN
  PERFORM FROM grants.assignment a
    WHERE a.tenant_id = criterion.tenant_id AND a.stage_id = criterion.stage_id
      AND (a.status = 'submitted' OR EXISTS (
        SELECT FROM grants.score s
          WHERE s.tenant_id = a.tenant_id AND s.assignment_id = a.id))
    LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'A rubric keeps its criteria, weights, scales and score descriptions once a score is saved.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER check_rubric_unused_insert AFTER INSERT ON grants.rubric_criterion
  FOR EACH ROW EXECUTE FUNCTION grants.check_rubric_unused();
CREATE TRIGGER check_rubric_unused_delete AFTER DELETE ON grants.rubric_criterion
  FOR EACH ROW EXECUTE FUNCTION grants.check_rubric_unused();
CREATE TRIGGER check_rubric_unused_update AFTER UPDATE ON grants.rubric_criterion
  FOR EACH ROW
  WHEN ((OLD.weight, OLD.scale_min, OLD.scale_max, OLD.score_words)
        IS DISTINCT FROM (NEW.weight, NEW.scale_min, NEW.scale_max, NEW.score_words))
  EXECUTE FUNCTION grants.check_rubric_unused();

CREATE INDEX assignment_stage ON grants.assignment (tenant_id, stage_id, status);
