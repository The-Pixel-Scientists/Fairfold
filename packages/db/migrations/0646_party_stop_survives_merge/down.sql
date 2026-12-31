-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0646, down: a suppression stops only the person it names (0072).

CREATE OR REPLACE VIEW party.current_consent WITH (security_invoker = true) AS
SELECT DISTINCT ON (c.tenant_id, c.person_id, c.purpose, c.channel)
       c.tenant_id, c.person_id, c.purpose, c.channel, c.state, c.recorded_at,
       EXISTS (
         SELECT FROM party.suppression s
          WHERE s.tenant_id = c.tenant_id AND s.person_id = c.person_id
            AND s.channel = c.channel AND s.reason <> 'bounced'
            AND (s.purpose IS NULL OR s.purpose = c.purpose)
            AND NOT EXISTS (
              SELECT FROM party.consent g
               WHERE g.tenant_id = s.tenant_id AND g.person_id = s.person_id
                 AND g.purpose = c.purpose AND g.channel = s.channel
                 AND g.state = 'given' AND g.source = 'portal'
                 AND g.recorded_at > s.recorded_at)) AS suppressed
  FROM party.consent c
 ORDER BY c.tenant_id, c.person_id, c.purpose, c.channel, c.recorded_at DESC, c.id DESC;
