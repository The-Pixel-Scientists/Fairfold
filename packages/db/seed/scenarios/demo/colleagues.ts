// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Demo: more than one person on an application, and a grantee asking for a change.
//
// Jordan Heslop's Digital Inclusion grant for Brantmoor Digital Den has a
// colleague working on it with them, Priya Ramsden, who can write but not
// send; a second invitation, to the group's volunteer coordinator, is still
// waiting. Jordan has asked for more time to finish, which waits for the
// grants team on the grant page, with the ask on the application's thread.

import { dateFormatOf } from '@pixel-scientists/domain/platform';
import type { PartWriter } from '../wave1/write.ts';
import { addPerson, personEmail } from '../wave1/write.ts';

const DAY = 86_400_000;
const dateFromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const longDay = (date: string) =>
  dateFormatOf({
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));

const COLLEAGUE = ['Priya', 'Ramsden'] as const;
const INVITED = ['Sam', 'Whitby'] as const;

export async function writeColleagues(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const { rows } = await client.query<{
    application: string;
    organisation: string;
    person: string;
    membership: string;
    thread: string | null;
  }>(
    `SELECT a.id AS application, o.id AS organisation, pe.id AS person, m.id AS membership,
            (SELECT l.thread_id FROM grants.application_message l
              WHERE l.tenant_id = a.tenant_id AND l.application_id = a.id) AS thread
       FROM grants.application a
       JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
       JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
       JOIN party.person pe ON pe.tenant_id = a.tenant_id AND pe.id = a.applicant_person_id
       JOIN app.membership m ON m.tenant_id = a.tenant_id AND m.user_id = pe.user_id
      WHERE a.tenant_id = $1 AND a.status = 'submitted' AND o.name = 'Brantmoor Digital Den'
        AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
        AND pe.given_name = 'Jordan' AND pe.family_name = 'Heslop'
      LIMIT 1`,
    [tenantId],
  );
  const found = rows[0];
  if (found === undefined) return;

  // Priya is a contact for the Den too, and works on the grant with Jordan.
  const priya = await addPerson(writer, COLLEAGUE, personEmail(tenant, 'applicants', COLLEAGUE));
  await insert('party.relationship', {
    tenant_id: tenantId,
    type: 'contact_for',
    subject_id: priya,
    subject_kind: 'person',
    object_id: found.organisation,
    object_kind: 'organisation',
  });
  // A row that names its person is accepted as it is made.
  await insert('grants.application_colleague', {
    tenant_id: tenantId,
    application_id: found.application,
    person_id: priya,
    may_submit: false,
    invited_by: found.membership,
  });
  await insert('grants.application_colleague', {
    tenant_id: tenantId,
    application_id: found.application,
    email: personEmail(tenant, 'applicants', INVITED),
    may_submit: false,
    invited_by: found.membership,
  });

  // Jordan asks for more time, on the application's thread.
  let thread = found.thread;
  if (thread === null) {
    thread = await insert('app.message_thread', { tenant_id: tenantId });
    await insert('grants.application_message', {
      tenant_id: tenantId,
      application_id: found.application,
      thread_id: thread,
    });
  }
  const endOn = dateFromNow(285);
  const message = await insert('app.message', {
    tenant_id: tenantId,
    thread_id: thread,
    side: 'applicant',
    body:
      `Asked to change the grant: more time, to finish by ${longDay(endOn)}.\n\n` +
      'Our laptop supplier has stopped taking donations from businesses, so we have had fewer ' +
      'machines to refurbish than planned. A new supplier starts in the new year. With three more ' +
      'months we can still give out all 120 laptops and run the lessons that go with them.',
    author_person_id: found.person,
  });
  await insert('grants.variation_request', {
    tenant_id: tenantId,
    application_id: found.application,
    kind: 'time',
    proposed_end_on: endOn,
    message_id: message,
    requested_by: found.membership,
  });
}
