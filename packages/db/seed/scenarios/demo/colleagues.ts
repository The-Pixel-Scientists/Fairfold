// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Demo: more than one person on an application, and a grantee asking for a change.
//
// Jordan Heslop's Digital Inclusion grant for Brantmoor Digital Den has a
// colleague working on it with them, Priya Ramsden, who can write but not
// send; a second invitation, to the group's volunteer coordinator, is still
// waiting. Jordan has asked for more time to finish, which waits for the
// grants team on the grant page, with the ask in a conversation of its own. Staff have
// asked Priya something on her own, and her emailed answer waits for them. Jordan has
// also answered the reminder about a late report by email, asking for two things at once,
// which the grants team has written down and not decided.

import { dateFormatOf } from '@pixel-scientists/domain/platform';
import type { PartWriter } from '../wave1/write.ts';
import { addPerson, personEmail } from '../wave1/write.ts';

const DAY = 86_400_000;
const dateFromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
/** A date in words, as an email writes it. */
export const longDay = (date: string) =>
  dateFormatOf({
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));

const COLLEAGUE = ['Priya', 'Ramsden'] as const;
const INVITED = ['Sam', 'Whitby'] as const;
const ASKER = ['Jordan', 'Heslop'] as const;

const inSentence = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);

export async function writeColleagues(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const { rows } = await client.query<{
    application: string;
    organisation: string;
    person: string;
    membership: string;
  }>(
    `SELECT a.id AS application, o.id AS organisation, pe.id AS person, m.id AS membership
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

  const conversation = async (subject: string, audience: string | null = null) => {
    const thread = await insert('app.message_thread', { tenant_id: tenantId, subject });
    await insert('grants.application_message', {
      tenant_id: tenantId,
      application_id: found.application,
      thread_id: thread,
      audience_person_id: audience,
    });
    return thread;
  };

  // Staff write to Priya alone, whom Jordan does not see there. Her answer came from an address
  // the Den's grant does not know, so it waits for staff to say whether it is hers.
  const alone = await conversation('Who will run the lessons?', priya);
  await insert('app.message', {
    tenant_id: tenantId,
    thread_id: alone,
    side: 'staff',
    body:
      'Hello Priya. Jordan tells us you now run the lessons. Could you tell us which days they ' +
      'are on, so that we can visit one?',
    author_membership_id: writer.member('programme_manager'),
  });
  await insert('grants.message_email', {
    tenant_id: tenantId,
    thread_id: alone,
    person_id: priya,
    from_name: COLLEAGUE.join(' '),
    from_address: 'priya.at.home@example.net',
    state: 'waiting',
    held_for: 'other_sender',
    body: 'Tuesdays and Thursdays, four until six. Come to any of them, we would love to see you.',
    received_at: new Date(),
  });

  // Jordan asks for more time.
  const endOn = dateFromNow(285);
  const message = await insert('app.message', {
    tenant_id: tenantId,
    thread_id: await conversation('Change to the grant: more time'),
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

  await writeAnswerToReminder(writer, {
    ...found,
    email: personEmail(tenant, 'applicants', ASKER),
  });
}

interface Grantee {
  readonly application: string;
  readonly person: string;
  readonly email: string;
}

/** Jordan's answer to the reminder about the late report, and what it asks to change (ADR 0097). */
async function writeAnswerToReminder(writer: PartWriter, grantee: Grantee): Promise<void> {
  const { client, insert, tenantId } = writer;
  const { rows: late } = await client.query<{ report: string; thread: string }>(
    `SELECT r.id AS report, l.thread_id AS thread
       FROM grants.progress_report r
       JOIN grants.application_message l
         ON l.tenant_id = r.tenant_id AND l.progress_report_id = r.id
      WHERE r.tenant_id = $1 AND r.application_id = $2 AND r.state = 'due'
        AND r.due_on < current_date
      ORDER BY r.due_on LIMIT 1`,
    [tenantId, grantee.application],
  );
  // The two largest lines of one period, so there is money to move.
  const { rows: lines } = await client.query<{
    category: string;
    year: number;
    quarter: number | null;
  }>(
    `SELECT category, year, quarter FROM grants.budget_line
      WHERE tenant_id = $1 AND application_id = $2
      ORDER BY year, quarter NULLS FIRST, planned_minor DESC, category LIMIT 2`,
    [tenantId, grantee.application],
  );
  const [from, to] = lines;
  if (late[0] === undefined || from === undefined || to === undefined) return;
  const { report, thread } = late[0];
  const dueOn = dateFromNow(24);
  const body =
    'Sorry this is late. Our coordinator left last month, and I am picking up the figures from ' +
    `their notes. Could we have until ${longDay(dueOn)} to send it?\n\n` +
    `We would also like to move £600 of the money for ${inSentence(from.category)} to ` +
    `${inSentence(to.category)}. It is the same award, spent a little differently.`;
  const message = await insert('app.message', {
    tenant_id: tenantId,
    thread_id: thread,
    side: 'applicant',
    body,
    author_person_id: grantee.person,
  });
  await insert('grants.message_email', {
    tenant_id: tenantId,
    thread_id: thread,
    person_id: grantee.person,
    message_id: message,
    from_name: ASKER.join(' '),
    from_address: grantee.email,
    state: 'added',
    received_at: new Date(),
  });
  const logged = {
    tenant_id: tenantId,
    application_id: grantee.application,
    message_id: message,
    requested_by: writer.member('programme_manager'),
    logged: true,
  };
  await insert('grants.variation_request', {
    ...logged,
    kind: 'report',
    progress_report_id: report,
    proposed_due_on: dueOn,
  });
  await insert('grants.variation_request', {
    ...logged,
    kind: 'budget',
    moves: JSON.stringify([{ from, to, amountMinor: 60_000 }]),
  });
}
