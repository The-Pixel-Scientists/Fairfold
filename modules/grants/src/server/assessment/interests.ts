// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The interests reviewers have declared in the applicants they might be
// given (#394, ADR 0069). Grants asks and keeps nothing: the register is
// Governance's, passed in by the API, and a tenant without Governance has
// none to check. An application for an individual has no organisation to
// check against but its host, where it names one.

import type { Tx } from '../programme/tables.ts';
import type { GrantsTasks } from '../tasks/context.ts';
import { tellOfTask, type Audit } from '../tasks/make.ts';
import type { AssessmentDependencies } from './context.ts';
import { assessmentDb } from './tables.ts';

/** The task's title. It names nobody, since a task outlives an erasure. */
const interestTask = 'Check who reviews this: a reviewer has declared an interest';

export interface DeclaredInterests {
  readonly rule: 'warn' | 'stop';
  /** Each reviewer with an interest, with each submission it touches. */
  readonly pairs: readonly { readonly submissionId: string; readonly membershipId: string }[];
}

export async function declaredInterests(
  tx: Tx,
  deps: AssessmentDependencies,
  submissionIds: readonly string[],
  membershipIds: readonly string[],
): Promise<DeclaredInterests> {
  if (deps.reviewerInterests === undefined) return { rule: 'warn', pairs: [] };
  const rows = await assessmentDb(tx)
    .selectFrom('grants.application')
    .select(['id', 'organisation_id', 'host_organisation_id'])
    .where('id', 'in', [...submissionIds])
    .execute();
  const about = rows.flatMap((row) =>
    [row.organisation_id, row.host_organisation_id].flatMap((organisationId) =>
      organisationId === null ? [] : [{ submissionId: row.id, organisationId }],
    ),
  );
  const { rule, interests } = await deps.reviewerInterests(
    tx,
    membershipIds,
    about.map((entry) => entry.organisationId),
  );
  return {
    rule,
    pairs: interests.flatMap(({ membershipId, organisationId }) =>
      about.flatMap((entry) =>
        entry.organisationId === organisationId
          ? [{ submissionId: entry.submissionId, membershipId }]
          : [],
      ),
    ),
  };
}

/**
 * An interest declared, or linked to its organisation, after the review was
 * given out: a task on each application still to be decided, for whoever
 * chose the reviewer. The application's page says which reviewer it is.
 */
export async function tellOfInterest(
  tx: Tx,
  tasks: GrantsTasks,
  audit: Audit,
  membershipIds: readonly string[],
  organisationId: string,
): Promise<void> {
  if (membershipIds.length === 0) return;
  const given = await assessmentDb(tx)
    .$extendTables<{ 'grants.decision': { application_id: string; released_at: Date | null } }>()
    .selectFrom('grants.assignment as a')
    .innerJoin('grants.application as p', 'p.id', 'a.application_id')
    .leftJoin('grants.decision as d', 'd.application_id', 'p.id')
    .select(['a.application_id', 'a.created_by'])
    .where('a.reviewer_membership_id', 'in', [...membershipIds])
    .where('a.status', '<>', 'conflicted')
    .where('p.status', '=', 'submitted')
    .where('d.released_at', 'is', null)
    .where((eb) =>
      eb.or([
        eb('p.organisation_id', '=', organisationId),
        eb('p.host_organisation_id', '=', organisationId),
      ]),
    )
    .orderBy('a.created_at')
    .execute();
  for (const { application_id: applicationId, created_by: assignedBy } of given) {
    await tellOfTask(tx, tasks, audit, applicationId, {
      title: interestTask,
      memberId: assignedBy ?? '',
      permission: 'grants.reviews.assign',
    });
  }
}
