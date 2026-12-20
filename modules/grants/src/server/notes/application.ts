// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The application a note or message is about. Staff never see a draft, and an
// applicant reaches only their own application, so a draft, someone else's
// application and an id that exists nowhere all answer the same: no record.

import type { Tx } from '../programme/tables.ts';
import { noteDb } from './tables.ts';

type Colleagues = {
  'grants.application_colleague': {
    application_id: string;
    person_id: string | null;
    ending: string | null;
  };
};

export interface SubmittedApplication {
  readonly id: string;
  readonly applicantPersonId: string;
}

/**
 * The submitted or withdrawn application, in the caller's tenant, or undefined. With `lock`
 * the row is held until the transaction ends, so two first messages are made one after the other.
 */
export async function submittedApplication(
  tx: Tx,
  applicationId: string,
  /** With `applicantPersonId`, only an application that person works on, as applicant or colleague (#242). */
  options: { applicantPersonId?: string; lock?: boolean } = {},
): Promise<SubmittedApplication | undefined> {
  let query = noteDb(tx)
    .selectFrom('grants.application')
    .select(['id', 'applicant_person_id'])
    .where('id', '=', applicationId)
    .where('status', '<>', 'draft');
  const personId = options.applicantPersonId;
  if (personId !== undefined) {
    const colleagues = tx
      .$extendTables<Colleagues>()
      .selectFrom('grants.application_colleague')
      .select('application_id')
      .where('person_id', '=', personId)
      .where('ending', 'is', null);
    query = query.where((eb) =>
      eb.or([eb('applicant_person_id', '=', personId), eb('id', 'in', colleagues)]),
    );
  }
  const row = await (options.lock === true ? query.forNoKeyUpdate() : query).executeTakeFirst();
  return row === undefined ? undefined : { id: row.id, applicantPersonId: row.applicant_person_id };
}
