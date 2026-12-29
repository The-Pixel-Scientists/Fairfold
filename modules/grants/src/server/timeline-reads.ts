// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What grants says now about one application or one decision, for crm's
// timeline handler (ADR 0016, ADR 0034), which runs as the worker in the
// event's tenant transaction, so row-level security keeps every answer in the
// tenant. Ids and times only. Both reads answer nothing while grants is
// switched off, and a decision only once it is released (rule 8): an
// unreleased one is not there as far as the caller can tell. Neither writes
// an audit event.

import {
  timelineApplicationSchema,
  timelineDecisionSchema,
  type GrantsTimelineReads,
} from '../contracts/index.ts';
import { applicationsDb } from './applications/tables.ts';
import { decisionsDb } from './decisions/tables.ts';
import type { Tx } from './programme/tables.ts';

/** Whether grants is switched on for the funder. */
export async function grantsIsOn(tx: Tx): Promise<boolean> {
  const row = await decisionsDb(tx)
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'grants')
    .executeTakeFirst();
  return row?.enabled === true;
}

export const grantsTimelineReads: GrantsTimelineReads<Tx> = {
  async application(tx, applicationId) {
    if (!(await grantsIsOn(tx))) return null;
    const row = await applicationsDb(tx)
      .selectFrom('grants.application')
      .select(['organisation_id', 'applicant_person_id', 'submitted_at'])
      .where('id', '=', applicationId)
      .where('status', '<>', 'draft')
      .executeTakeFirst();
    if (row === undefined || row.submitted_at === null) return null;
    return timelineApplicationSchema.parse({
      organisationId: row.organisation_id,
      applicantPersonId: row.applicant_person_id,
      submittedAt: row.submitted_at,
    });
  },

  async releasedDecision(tx, decisionId) {
    if (!(await grantsIsOn(tx))) return null;
    const row = await decisionsDb(tx)
      .selectFrom('grants.decision as d')
      .innerJoin('grants.application as a', 'a.id', 'd.application_id')
      .select(['a.organisation_id', 'a.applicant_person_id', 'd.released_at'])
      .where('d.id', '=', decisionId)
      .where('d.released_at', 'is not', null)
      .executeTakeFirst();
    if (row === undefined) return null;
    return timelineDecisionSchema.parse({
      organisationId: row.organisation_id,
      recipientPersonId: row.applicant_person_id,
      releasedAt: row.released_at,
    });
  },
};
