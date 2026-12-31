// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tells whoever recorded an award that its applicant has withdrawn before it
// was released (#1162): the award then counts in no figure, and nobody else
// would say so. A person who has left, or has no email, is told nothing.

import type { MailSender } from '../decisions/context.ts';
import { contactDetails, personIdForUser } from '@pixel-scientists/party/server';

import { applicantNames, applicantParty } from '../applicants.ts';
import type { Tx } from '../programme/tables.ts';
import { applicationsDb } from './tables.ts';

export async function tellWhoAwarded(
  tx: Tx,
  sender: MailSender,
  applicationId: string,
  requestId: string,
): Promise<void> {
  const about = await applicationsDb(tx)
    .$extendTables<{
      'app.membership': { id: string; user_id: string | null; status: string };
      'grants.decision': { recorded_by: string };
    }>()
    .selectFrom('grants.decision as d')
    .innerJoin('grants.application as a', 'a.id', 'd.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .innerJoin('app.membership as m', 'm.id', 'd.recorded_by')
    .select([
      'a.organisation_id',
      'a.applicant_person_id',
      'p.title as programme',
      'r.title as round',
      'm.user_id',
      'm.status',
    ])
    .where('d.application_id', '=', applicationId)
    .where('d.outcome', '=', 'accepted')
    .executeTakeFirst();
  if (about?.status !== 'active' || about.user_id === null) return;
  const personId = await personIdForUser(tx, about.user_id);
  const contact = personId === null ? null : await contactDetails(tx, personId);
  if (contact === null) return;
  const applicant = applicantParty(about);
  const name = (await applicantNames(tx, [applicant])).get(applicant) ?? 'The applicant';
  await sender.send({
    to: contact.email,
    subject: `${name} has withdrawn an application you awarded`,
    text: [
      'Hello,',
      '',
      `${name} has withdrawn its application to ${about.programme} (${about.round}). You had recorded an award for it, which had not been released.`,
      '',
      'The award no longer counts in any figure, and nothing will be paid on it. The decision stays in the history of the application. There is nothing you need to do.',
    ].join('\n'),
    requestId,
  });
}
