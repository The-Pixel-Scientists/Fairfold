// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What other modules ask grants about a funded grant (ADR 0016): impact's
// portal routes, for the grant a grantee reports figures for, and its
// console list, for each grant's name; and crm, for who an email's grants
// are for.

import { personIdForUser } from '@pixel-scientists/party/server';

import { applicantNames, applicantParty } from '../applicants.ts';
import { submittedApplication } from '../notes/application.ts';
import type { Tx } from '../programme/tables.ts';
import { agreedStart } from '../ratings/read.ts';
import { submissionsDb } from '../submissions/tables.ts';
import { currentAward, isClosed } from './tables.ts';

export interface OwnGrant {
  readonly id: string;
  readonly programmeId: string;
  /** Whether the award is closed, so takes no more reports. */
  readonly closed: boolean;
  /** The day it was agreed to start, or null where it has no dates of its own. */
  readonly startsOn: string | null;
}

/**
 * The caller's own application, when its award is released, or null: an
 * application made by someone else, a draft, one with no released award
 * and an id that exists nowhere all answer the same. With `lock` the
 * application is held until the transaction ends.
 */
export async function ownGrant(
  tx: Tx,
  userId: string,
  applicationId: string,
  lock = false,
): Promise<OwnGrant | null> {
  const personId = await personIdForUser(tx, userId);
  if (personId === null) return null;
  const application = await submittedApplication(tx, applicationId, {
    applicantPersonId: personId,
    lock,
  });
  if (application === undefined) return null;
  const award = await currentAward(tx, application.id);
  if (award.awardMinor === null || !award.released) return null;
  const row = await submissionsDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .select('r.programme_id')
    .where('a.id', '=', application.id)
    .executeTakeFirstOrThrow();
  return {
    id: application.id,
    programmeId: row.programme_id,
    closed: await isClosed(tx, application.id),
    startsOn: await agreedStart(tx, application.id),
  };
}

/** Each grant's name for staff: its organisation and round, such as "Harbour Trust, Spring 2027". */
export async function grantLabels(
  tx: Tx,
  applicationIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (applicationIds.length === 0) return new Map();
  const rows = await submissionsDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .select((eb) => [
      'a.id',
      eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('organisation_id'),
      'r.title',
    ])
    .where('a.id', 'in', applicationIds)
    .execute();
  const organisations = await applicantNames(
    tx,
    rows.map((row) => row.organisation_id),
  );
  return new Map(
    rows.map((row) => [row.id, `${organisations.get(row.organisation_id) ?? ''}, ${row.title}`]),
  );
}

/** The party each of these applications is from. One not sent yet is left out, as staff never see it. */
export async function applicantParties(
  tx: Tx,
  applicationIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (applicationIds.length === 0) return new Map();
  const rows = await submissionsDb(tx)
    .selectFrom('grants.application')
    .select(['id', 'organisation_id', 'applicant_person_id'])
    .where('id', 'in', applicationIds)
    .where('status', '<>', 'draft')
    .execute();
  return new Map(rows.map((row) => [row.id, applicantParty(row)]));
}
