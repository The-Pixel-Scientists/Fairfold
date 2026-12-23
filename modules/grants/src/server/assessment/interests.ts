// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The interests reviewers have declared in the applicants they might be
// given (#394, ADR 0069). Grants asks and keeps nothing: the register is
// Governance's, passed in by the API, and a tenant without Governance has
// none to check. An application for an individual has no organisation to
// check against but its host, where it names one.

import type { Tx } from '../programme/tables.ts';
import type { AssessmentDependencies } from './context.ts';
import { assessmentDb } from './tables.ts';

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
