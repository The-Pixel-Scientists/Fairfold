// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who works on an application (#242, migration 0340): its applicant, and the
// colleagues they invited who accepted and have not left. Each of them reaches
// the application in the portal, and the applicant's routes read and change
// it alike. Speaking for the organisation (submitting, sending changes,
// withdrawing, accepting the agreement and sending a progress report) stays
// with the applicant and the colleagues they let submit. The applicant's own
// equality monitoring answers are theirs alone, and only the applicant
// invites or removes colleagues.

import { personIdForUser } from '@pixel-scientists/party/server';

import { applicationsDb, type ApplicationsDb } from '../applications/tables.ts';
import type { Tx } from '../programme/tables.ts';

/** How a person stands on an application. */
export interface Standing {
  readonly role: 'applicant' | 'colleague';
  /** Whether they may speak for the organisation: submit, withdraw, accept and report. */
  readonly maySubmit: boolean;
}

/** Why a colleague is refused what only someone who speaks for the organisation does. */
export const standingRefusals = {
  notToSubmit:
    'Only the applicant, or a colleague they let submit, can do this for the organisation. Ask the applicant to do it, or to let you submit.',
  notApplicant: 'Only the applicant can do this.',
} as const;

/** The ids of the applications the person works on as a colleague, as a subquery. */
export const colleagueOf = (db: ApplicationsDb, personId: string) =>
  db
    .selectFrom('grants.application_colleague')
    .select('application_id')
    .where('person_id', '=', personId)
    .where('ending', 'is', null);

/** How the person stands on the application, or null where they do not work on it. */
export async function standingOf(
  tx: Tx,
  applicationId: string,
  personId: string,
): Promise<Standing | null> {
  const db = applicationsDb(tx);
  const application = await db
    .selectFrom('grants.application')
    .select('applicant_person_id')
    .where('id', '=', applicationId)
    .executeTakeFirst();
  if (application === undefined) return null;
  if (application.applicant_person_id === personId) return { role: 'applicant', maySubmit: true };
  const colleague = await db
    .selectFrom('grants.application_colleague')
    .select('may_submit')
    .where('application_id', '=', applicationId)
    .where('person_id', '=', personId)
    .where('ending', 'is', null)
    .executeTakeFirst();
  return colleague === undefined ? null : { role: 'colleague', maySubmit: colleague.may_submit };
}

/** How each person stands on each of the applications, for a list. */
export async function standingsOf(
  tx: Tx,
  applications: readonly { readonly id: string; readonly applicant_person_id: string }[],
  personId: string,
): Promise<ReadonlyMap<string, Standing>> {
  const ids = applications.map(({ id }) => id);
  const colleagues =
    ids.length === 0
      ? []
      : await applicationsDb(tx)
          .selectFrom('grants.application_colleague')
          .select(['application_id', 'may_submit'])
          .where('application_id', 'in', ids)
          .where('person_id', '=', personId)
          .where('ending', 'is', null)
          .execute();
  const places = new Map(colleagues.map((row) => [row.application_id, row.may_submit]));
  return new Map(
    applications.flatMap(({ id, applicant_person_id }): [string, Standing][] => {
      if (applicant_person_id === personId) return [[id, { role: 'applicant', maySubmit: true }]];
      const maySubmit = places.get(id);
      return maySubmit === undefined ? [] : [[id, { role: 'colleague', maySubmit }]];
    }),
  );
}

interface Refusing {
  readonly notFound: () => Error;
  readonly refuse: (status: 409, detail: string) => Error;
}

/**
 * Refuses, with a problem that says why, unless the session's person may
 * speak for the organisation on the application. Someone who does not work
 * on it has had a 404 from the route's scope rule already, and gets one here.
 */
export async function requireMaySubmit(
  tx: Tx,
  deps: Refusing,
  applicationId: string,
  userId: string,
): Promise<Standing> {
  const personId = await personIdForUser(tx, userId);
  const standing = personId === null ? null : await standingOf(tx, applicationId, personId);
  if (standing === null) throw deps.notFound();
  if (!standing.maySubmit) throw deps.refuse(409, standingRefusals.notToSubmit);
  return standing;
}

/** Refuses, as requireMaySubmit() does, unless the session's person is the applicant. Answers their person. */
export async function requireApplicant(
  tx: Tx,
  deps: Refusing,
  applicationId: string,
  userId: string,
): Promise<string> {
  const personId = await personIdForUser(tx, userId);
  const standing = personId === null ? null : await standingOf(tx, applicationId, personId);
  if (standing === null || personId === null) throw deps.notFound();
  if (standing.role !== 'applicant') throw deps.refuse(409, standingRefusals.notApplicant);
  return personId;
}
