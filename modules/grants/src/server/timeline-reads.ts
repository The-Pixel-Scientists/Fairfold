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

/** What a timeline item is about: its application, what that was to, and a released decision's outcome. */
export interface TimelineItem {
  readonly applicationId: string;
  /** The programme and the round, such as "Community Spaces Fund, Autumn 2026". */
  readonly title: string;
  /** `accepted`, `waitlisted` or `declined` for a decision; null for an application. */
  readonly outcome: string | null;
}

/**
 * What Grants says now about the applications and decisions that another
 * tool's timeline names, by the id each item holds, for a member who may
 * read applications: the caller checks that. A draft, a decision that is
 * not released and an id that is nowhere are left out, and so is everything
 * while Grants is switched off. Nothing is written.
 */
export async function grantsTimelineItems(
  tx: Tx,
  sources: readonly { readonly entityType: string; readonly entityId: string }[],
): Promise<ReadonlyMap<string, TimelineItem>> {
  const found = new Map<string, TimelineItem>();
  const ids = (entityType: string) =>
    sources.filter((source) => source.entityType === entityType).map(({ entityId }) => entityId);
  const applications = ids('grants.application');
  const decisions = ids('grants.decision');
  if (applications.length + decisions.length === 0 || !(await grantsIsOn(tx))) return found;
  const db = decisionsDb(tx);
  const titled = db
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .where('a.status', '<>', 'draft');
  if (applications.length > 0) {
    const rows = await titled
      .select(['a.id', 'p.title as programme', 'r.title as round'])
      .where('a.id', 'in', applications)
      .execute();
    for (const row of rows) {
      found.set(row.id, {
        applicationId: row.id,
        title: `${row.programme}, ${row.round}`,
        outcome: null,
      });
    }
  }
  if (decisions.length > 0) {
    const rows = await titled
      .innerJoin('grants.decision as d', 'd.application_id', 'a.id')
      .select(['d.id', 'a.id as application_id', 'd.outcome'])
      .select(['p.title as programme', 'r.title as round'])
      .where('d.id', 'in', decisions)
      .where('d.released_at', 'is not', null)
      .execute();
    for (const row of rows) {
      found.set(row.id, {
        applicationId: row.application_id,
        title: `${row.programme}, ${row.round}`,
        outcome: row.outcome,
      });
    }
  }
  return found;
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
