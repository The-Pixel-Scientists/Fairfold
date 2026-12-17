// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who an application is from (#209): its organisation, or, for an
// individual's application, the person who applies. Reads that name an
// application's applicant go through here, so both kinds read alike.

import { organisationNames, peopleByIds } from '@pixel-scientists/party/server';

import type { Tx } from './programme/tables.ts';

/** The columns an application names its applicant by. */
export interface ApplicantColumns {
  readonly organisation_id: string | null;
  readonly applicant_person_id: string;
}

/** The party an application is from: its organisation, or for an individual, the applicant. */
export const applicantParty = (row: ApplicantColumns): string =>
  row.organisation_id ?? row.applicant_person_id;

/** Whether an application is an individual's. */
export const isIndividual = (row: Pick<ApplicantColumns, 'organisation_id'>): boolean =>
  row.organisation_id === null;

/** The applicant's kind, as contracts give it. */
export const applicantKind = (row: Pick<ApplicantColumns, 'organisation_id'>) =>
  row.organisation_id === null ? ('individual' as const) : ('organisation' as const);

/**
 * Names by party id, organisations and people alike: an organisation's
 * name, or a person's given and family names. An id with no record is left
 * out, so the caller's fallback holds.
 */
export async function applicantNames(
  tx: Tx,
  partyIds: Iterable<string>,
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(partyIds)];
  if (ids.length === 0) return new Map();
  const organisations = await organisationNames(tx, ids);
  const rest = ids.filter((id) => !organisations.has(id));
  const people = await peopleByIds(tx, rest);
  const names = new Map(organisations);
  for (const [id, label] of people) names.set(id, label.name ?? '');
  return names;
}

/**
 * An individual applicant, in the shape an organisation's summary has, so
 * a submission reads alike whoever applies: their name, the legal form
 * `individual` and no identifiers. Undefined when there is no such person.
 */
export async function individualAsApplicant(
  tx: Tx,
  personId: string,
): Promise<
  | {
      id: string;
      name: string;
      legalForm: string;
      identifiers: { scheme: string; identifier: string; verified: boolean }[];
    }
  | undefined
> {
  const person = (await peopleByIds(tx, [personId])).get(personId);
  if (person === undefined) return undefined;
  return { id: personId, name: person.name ?? '', legalForm: 'individual', identifiers: [] };
}
