// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What staff are told links one submission to another: a registered number
// two organisations' records share (#1116), and a person who sent more than
// one (#1177). Applicants type their own numbers and nobody may have checked
// them, so a shared one is shown and never refuses anybody.

import {
  organisationNames,
  organisationsSharingNumbers,
  type SharedNumber,
} from '@pixel-scientists/party/server';

import type { SameNumber, SentAlso } from '../../contracts/index.ts';
import { applicantNames } from '../applicants.ts';
import { entryOf, waitUntil } from '../programme/entry.ts';
import type { Tx } from '../programme/tables.ts';
import { submissionsDb } from './tables.ts';

/**
 * For each of these organisations, the others with one of its numbers that
 * have applied to the round too, or were declined and still have to wait.
 */
export async function sameNumbers(
  tx: Tx,
  roundId: string,
  organisationIds: readonly string[],
): Promise<ReadonlyMap<string, SameNumber[]>> {
  const shared = await organisationsSharingNumbers(tx, organisationIds);
  const others = [...new Set(shared.map(({ other }) => other))];
  if (others.length === 0) return new Map();
  const names = await organisationNames(tx, others);
  const here = new Map(
    (
      await submissionsDb(tx)
        .selectFrom('grants.application')
        .select(['id', 'organisation_id'])
        .where('round_id', '=', roundId)
        .where('organisation_id', 'in', others)
        .where('status', '=', 'submitted')
        .execute()
    ).map((row) => [row.organisation_id, row.id]),
  );
  const waits = new Map<string, string | null>();
  if ((await entryOf(tx, roundId)).reapplyAfterMonths !== null) {
    for (const other of others) waits.set(other, await waitUntil(tx, roundId, other));
  }

  const found = new Map<string, SameNumber[]>();
  const add = ({ organisation, other, identifier }: SharedNumber) => {
    const submissionId = here.get(other) ?? null;
    const until = waits.get(other) ?? null;
    if (submissionId === null && until === null) return;
    const list = found.get(organisation) ?? [];
    if (list.some(({ organisationId }) => organisationId === other)) return;
    const name = names.get(other) ?? '';
    list.push({ organisationId: other, name, identifier, submissionId, waitUntil: until });
    found.set(organisation, list);
  };
  shared.forEach(add);
  return found;
}

/** The other applications this person has sent in the round, by the name each was sent for. */
export async function alsoSentBy(
  tx: Tx,
  roundId: string,
  personId: string,
  submissionId: string,
): Promise<SentAlso[]> {
  const rows = await submissionsDb(tx)
    .selectFrom('grants.application')
    .select((eb) => [
      'id',
      'status',
      eb.fn.coalesce('organisation_id', 'applicant_person_id').$notNull().as('applicant_id'),
    ])
    .where('round_id', '=', roundId)
    .where('applicant_person_id', '=', personId)
    .where('id', '<>', submissionId)
    .where('status', 'in', ['submitted', 'withdrawn'])
    .orderBy('submitted_at')
    .orderBy('id')
    .execute();
  if (rows.length === 0) return [];
  const names = await applicantNames(
    tx,
    rows.map((row) => row.applicant_id),
  );
  return rows.map((row) => ({
    submissionId: row.id,
    name: names.get(row.applicant_id) ?? '',
    withdrawn: row.status === 'withdrawn',
  }));
}
