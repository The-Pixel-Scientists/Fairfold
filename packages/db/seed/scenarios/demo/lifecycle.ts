// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Each demo grant's status and the person looking after it, over time
// (#205), so a grant's page never says "None given yet" for a grant that has
// been paid for months. Every award released to its applicant was under
// offer from the day it was released and in delivery (the "awarded" key)
// once its agreement was accepted, or straight away where it has none; a
// grant closed out was completed on the day it closed. Whoever owns the
// application is its case officer from the day the award was released; an
// award nobody owned yet goes to the programme managers in turn, so the
// register's officer and the grant page agree.
// Run last: it reads decisions, agreements, closeouts and owners as the
// other parts left them.

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

export async function writeLifecycle(writer: PartWriter): Promise<void> {
  const { client, tenantId } = writer;
  await backdated(client, [['grants.application_owner', 'set_assigned_at']], async () => {
    await client.query(
      `WITH managers AS (
         SELECT id, row_number() OVER (ORDER BY id) - 1 AS turn, count(*) OVER () AS size
           FROM app.membership
          WHERE tenant_id = $1 AND status = 'active' AND 'programme_manager' = ANY (roles)
       ), awards AS (
         SELECT d.tenant_id, d.application_id, d.recorded_by, d.released_at,
                row_number() OVER (ORDER BY d.released_at, d.application_id) - 1 AS n
           FROM grants.decision d
          WHERE d.tenant_id = $1 AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM grants.application_owner o
                             WHERE o.tenant_id = d.tenant_id AND o.application_id = d.application_id)
       )
       INSERT INTO grants.application_owner
         (tenant_id, application_id, membership_id, assigned_by, assigned_at)
       SELECT a.tenant_id, a.application_id, m.id, a.recorded_by, a.released_at
         FROM awards a JOIN managers m ON m.turn = a.n % m.size`,
      [tenantId],
    );
  });
  // Under offer from release, where an agreement came later.
  await client.query(
    `INSERT INTO grants.grant_status (tenant_id, application_id, status, effective_on, recorded_by)
     SELECT d.tenant_id, d.application_id, 'under_offer',
            (d.released_at AT TIME ZONE 'Europe/London')::date,
            coalesce(d.released_by, d.recorded_by)
       FROM grants.decision d
       JOIN grants.agreement a ON a.tenant_id = d.tenant_id AND a.application_id = d.application_id
      WHERE d.tenant_id = $1 AND d.outcome = 'accepted' AND d.released_at IS NOT NULL`,
    [tenantId],
  );
  // In delivery once the agreement was accepted, or from release where there is none.
  await client.query(
    `INSERT INTO grants.grant_status (tenant_id, application_id, status, effective_on, recorded_by)
     SELECT d.tenant_id, d.application_id, 'awarded',
            greatest((d.released_at AT TIME ZONE 'Europe/London')::date,
                     coalesce((a.accepted_at AT TIME ZONE 'Europe/London')::date,
                              (d.released_at AT TIME ZONE 'Europe/London')::date)),
            coalesce(d.released_by, d.recorded_by)
       FROM grants.decision d
       LEFT JOIN grants.agreement a
         ON a.tenant_id = d.tenant_id AND a.application_id = d.application_id
      WHERE d.tenant_id = $1 AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
        AND (a.id IS NULL OR a.state = 'accepted')`,
    [tenantId],
  );
  await client.query(
    `INSERT INTO grants.grant_status (tenant_id, application_id, status, effective_on, recorded_by)
     SELECT c.tenant_id, c.application_id, 'completed',
            (c.closed_at AT TIME ZONE 'Europe/London')::date, c.closed_by
       FROM grants.closeout c
      WHERE c.tenant_id = $1`,
    [tenantId],
  );
  await client.query(
    `INSERT INTO grants.grant_role
       (tenant_id, application_id, role, membership_id, starts_on, ends_on, created_by)
     SELECT d.tenant_id, d.application_id, 'case_officer', o.membership_id,
            (d.released_at AT TIME ZONE 'Europe/London')::date,
            (c.closed_at AT TIME ZONE 'Europe/London')::date,
            o.assigned_by
       FROM grants.decision d
       JOIN grants.application_owner o
         ON o.tenant_id = d.tenant_id AND o.application_id = d.application_id
       LEFT JOIN grants.closeout c
         ON c.tenant_id = d.tenant_id AND c.application_id = d.application_id
      WHERE d.tenant_id = $1 AND d.outcome = 'accepted' AND d.released_at IS NOT NULL`,
    [tenantId],
  );
}
