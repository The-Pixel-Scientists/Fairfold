-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0746, up: a monitoring visit holds up to 200 follow-up actions,
-- not 50, so the ones a phone sends back for a long-running visit are all
-- kept (#1202). 200 of them at their longest still fit in what the history
-- keeps of one field (app.earlier_value). The list's shape is as migration
-- 0057 checks it.

ALTER TABLE assure.monitoring_visit
  DROP CONSTRAINT monitoring_visit_follow_ups_check,
  ADD CONSTRAINT monitoring_visit_follow_ups_check CHECK (
    jsonb_typeof(follow_ups) = 'array' AND jsonb_array_length(follow_ups) <= 200
    AND octet_length(follow_ups::text) <= 300000
    AND NOT jsonb_path_exists(follow_ups, '$[*] ? (@.type() != "object"
      || !exists(@.action ? (@.type() == "string"))
      || !exists(@.done ? (@.type() == "boolean")))'));
