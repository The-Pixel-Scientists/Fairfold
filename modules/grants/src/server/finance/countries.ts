// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The countries of an application (migration 0196): where its work happens
// and whose people benefit, each list in the order it was given. Staff keep
// them on a submitted application (handlers.ts) and, where the round asks
// (migration 0197), the applicant gives them while it is a draft
// (applicant.ts). Both replace the two lists whole.

import type {
  CountriesRequest,
  SubmissionCountries,
  SubmissionCountriesInput,
} from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { grantsDb } from '../programme/tables.ts';
import { financeDb } from './tables.ts';

/** Whether the round of an application asks its applicants for countries. */
export async function countriesRequestOf(tx: Tx, roundId: string): Promise<CountriesRequest> {
  const round = await grantsDb(tx)
    .selectFrom('grants.round')
    .select('countries_request')
    .where('id', '=', roundId)
    .executeTakeFirst();
  return round?.countries_request ?? 'none';
}

export async function readCountries(tx: Tx, applicationId: string): Promise<SubmissionCountries> {
  const rows = await financeDb(tx)
    .selectFrom('grants.application_country')
    .select(['role', 'country_code'])
    .where('application_id', '=', applicationId)
    .orderBy('role')
    .orderBy('position')
    .execute();
  const of = (role: 'work' | 'benefit') =>
    rows.filter((row) => row.role === role).map((row) => row.country_code);
  return { work: of('work'), benefit: of('benefit') };
}

/** Replaces both lists, each country written by `membershipId`. */
export async function replaceCountries(
  tx: Tx,
  applicationId: string,
  countries: SubmissionCountriesInput,
  membershipId: string,
): Promise<void> {
  const db = financeDb(tx);
  await db
    .deleteFrom('grants.application_country')
    .where('application_id', '=', applicationId)
    .execute();
  const rows = (['work', 'benefit'] as const).flatMap((role) =>
    countries[role].map((code, index) => ({ role, code, position: index + 1 })),
  );
  if (rows.length === 0) return;
  await db
    .insertInto('grants.application_country')
    .values((eb) =>
      rows.map(({ role, code, position }) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: applicationId,
        role,
        country_code: code,
        position,
        created_by: membershipId,
      })),
    )
    .execute();
}
