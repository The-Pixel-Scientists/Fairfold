-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0646, up: a stop holds after a merge (ADR 0033). A suppression
-- keeps the person it was recorded for, so merging that person into another
-- record left the record that stayed open to marketing. A person is now also
-- stopped by a suppression of anybody merged into them, until they agree
-- again from their own account. Undoing the merge undoes that too.

CREATE OR REPLACE VIEW party.current_consent WITH (security_invoker = true) AS
SELECT DISTINCT ON (c.tenant_id, c.person_id, c.purpose, c.channel)
       c.tenant_id, c.person_id, c.purpose, c.channel, c.state, c.recorded_at,
       EXISTS (
         SELECT FROM party.suppression s
          WHERE s.tenant_id = c.tenant_id
            AND (s.person_id = c.person_id
                 OR s.person_id IN (
                   SELECT m.id FROM party.party m
                    WHERE m.tenant_id = c.tenant_id AND m.merged_into = c.person_id))
            AND s.channel = c.channel AND s.reason <> 'bounced'
            AND (s.purpose IS NULL OR s.purpose = c.purpose)
            AND NOT EXISTS (
              SELECT FROM party.consent g
               WHERE g.tenant_id = s.tenant_id AND g.person_id IN (s.person_id, c.person_id)
                 AND g.purpose = c.purpose AND g.channel = s.channel
                 AND g.state = 'given' AND g.source = 'portal'
                 AND g.recorded_at > s.recorded_at)) AS suppressed
  FROM party.consent c
 ORDER BY c.tenant_id, c.person_id, c.purpose, c.channel, c.recorded_at DESC, c.id DESC;
