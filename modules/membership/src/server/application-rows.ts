// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading applications, for the list, a member's page and one application.

import type { ApplicationStatus, ApplicationSummary } from '../contracts/index.ts';
import { iso, isoOrNull, membershipDb, type MembershipDependencies, type Tx } from './context.ts';
import { memberReads } from './rows.ts';

/** An application still to be decided. */
export const OPEN: readonly ApplicationStatus[] = ['waiting', 'asked'];

export function applicationReads(deps: MembershipDependencies) {
  const { labels, unknown } = memberReads(deps);

  const applicationRows = (tx: Tx) =>
    membershipDb(tx)
      .selectFrom('membership.application as a')
      .innerJoin('membership.grade as g', 'g.id', 'a.grade_id')
      .leftJoin('membership.grade as f', 'f.id', 'a.from_grade_id')
      .select([
        'a.id',
        'a.member_id',
        'a.kind',
        'a.grade_id',
        'g.name as grade_name',
        'a.from_grade_id',
        'f.name as from_name',
        'a.source',
        'a.status',
        'a.message',
        'a.response_id',
        'a.decision_words',
        'a.decided_at',
        'a.decided_by',
        'a.approval_request_id',
        'a.created_at',
      ])
      .$narrowType<{
        kind: ApplicationSummary['kind'];
        source: ApplicationSummary['source'];
        status: ApplicationStatus;
      }>();

  type ApplicationRow = Awaited<
    ReturnType<ReturnType<typeof applicationRows>['executeTakeFirstOrThrow']>
  >;

  async function summaries(tx: Tx, rows: readonly ApplicationRow[]): Promise<ApplicationSummary[]> {
    const members = await labels(
      tx,
      rows.map((row) => row.member_id),
    );
    return rows.map((row) => ({
      id: row.id,
      member: members.get(row.member_id) ?? unknown(row.member_id),
      kind: row.kind,
      grade: { id: row.grade_id, name: row.grade_name },
      fromGrade:
        row.from_grade_id === null ? null : { id: row.from_grade_id, name: row.from_name ?? '' },
      status: row.status,
      source: row.source,
      sentAt: iso(row.created_at),
      decidedAt: isoOrNull(row.decided_at),
    }));
  }

  return { applicationRows, summaries };
}

export type ApplicationRow = Awaited<
  ReturnType<
    ReturnType<ReturnType<typeof applicationReads>['applicationRows']>['executeTakeFirstOrThrow']
  >
>;
