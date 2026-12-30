// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emails the demo funder's grants team dropped on a grant (ADR 0110). Most
// are kept for the team, on the grant and on the timeline of whoever they
// are about. One came to Callum Armstrong's own inbox from a grantee, so he
// put it into a conversation, where the grantee sees it too. Aisha's asks
// for something the team can act on: the visit Due Diligence has booked is
// a day her young people are at school until four.

import type { PartWriter } from '../wave1/write.ts';
import { personEmail } from '../wave1/write.ts';
import { longDay } from './colleagues.ts';
import { backdated, staffMember } from './desk.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;

interface FiledEmail {
  /** Whose grant it was dropped on. */
  readonly grantee: string;
  readonly days: number;
  /** Null where Callum sent it to the grantee. */
  readonly from: readonly [name: string, address: string] | null;
  readonly subject: string;
  readonly body: string;
}

/** The day of the visit booked to Low Fellgate Young Carers, in history.ts. */
const VISIT = 9;

const filed: readonly FiledEmail[] = [
  {
    grantee: 'Brantmoor Digital Den',
    days: -24,
    from: null,
    subject: 'Our visit to the Den',
    body:
      'Hello Jordan,\n\nThank you for having us next week. We would like to see a lesson if one is ' +
      'on, and to talk about how you check that laptops are wiped before they go out.\n\n' +
      'There is nothing you need to prepare.\n\nCallum',
  },
  {
    grantee: 'Brantmoor Digital Den',
    days: -13,
    from: ['Moira Fenwick', 'head@brantmoorprimary.example'],
    subject: 'Laptops from the Digital Den',
    body:
      'Dear Callum,\n\nJordan said you would like to hear how the laptops are going. Four of our ' +
      'families have had one since the start of the month, and Jordan has put six more on the ' +
      'list for January.\n\nOne mother told me she had been doing her daughter’s homework with ' +
      'her on a phone. Two of the parents have already been to an evening lesson. You are welcome ' +
      'to quote any of this.\n\nMoira Fenwick\nHead teacher, Brantmoor Primary School',
  },
  {
    grantee: 'Hollinsea Men’s Shed',
    days: -6,
    from: ['Graham Ord', 'g.ord@ropewalkyard.example'],
    subject: 'Lease at Ropewalk Yard',
    body:
      'Hello Callum,\n\nDerek asked me to confirm this for your file. The Shed’s lease has been ' +
      'renewed for five years from the first of next month, at the same rent.\n\n' +
      'Graham Ord\nRopewalk Yard',
  },
];

interface Grant {
  readonly application: string;
  readonly organisation: string;
  readonly person: string;
  readonly given: string;
  readonly family: string;
}

/** The newest grant a grantee was awarded, outside the big programme. */
async function grantOf({ client, tenantId }: PartWriter, grantee: string): Promise<Grant> {
  const { rows } = await client.query<Grant>(
    `SELECT a.id AS application, o.id AS organisation, pe.id AS person,
            pe.given_name AS given, pe.family_name AS family
       FROM grants.application a
       JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
       JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
       JOIN party.person pe ON pe.tenant_id = a.tenant_id AND pe.id = a.applicant_person_id
       JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
       JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
      WHERE a.tenant_id = $1 AND o.name = $2 AND d.outcome = 'accepted'
        AND d.released_at IS NOT NULL AND p.title = 'Digital Inclusion Fund'
      ORDER BY d.released_at DESC LIMIT 1`,
    [tenantId, grantee],
  );
  if (rows[0] === undefined) throw new Error(`${grantee} has no grant.`);
  return rows[0];
}

export async function writeFiledEmails(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const callum = staffMember(writer, ['Callum', 'Armstrong']);
  const ours = `callum.armstrong@${tenant.slug}.example`;
  const at = (days: number, hour: number) => {
    const day = new Date(Date.now() + days * DAY);
    day.setUTCHours(hour, 0, 0, 0);
    return day;
  };

  await backdated(
    client,
    [
      ['crm.logged_email', 'set_created_at'],
      ['crm.interaction', 'set_created_at'],
      ['app.message_thread', 'set_created_at'],
      ['app.message', 'set_created_at'],
      ['grants.application_message', 'set_created_at'],
      ['grants.message_email', 'set_created_at'],
    ],
    async () => {
      for (const { grantee, days, from, subject, body } of filed) {
        const grant = await grantOf(writer, grantee);
        const applicant = personEmail(tenant, 'applicants', [grant.given, grant.family]);
        const sentAt = at(days, 10);
        const filedAt = new Date(sentAt.getTime() + 2 * HOUR);
        const emailId = await insert('crm.logged_email', {
          tenant_id: tenantId,
          message_id: `<${String(-days)}.${grant.application}@mail.example>`,
          logged_by: callum,
          direction: from === null ? 'sent' : 'received',
          source: 'dropped',
          subject,
          sent_at: sentAt,
          from_name: from === null ? 'Callum Armstrong' : from[0],
          from_address: from === null ? ours : from[1],
          to_addresses: [from === null ? applicant : ours],
          cc_addresses: from === null ? [] : [applicant],
          body,
          created_at: filedAt,
        });
        for (const [party, role] of [
          [grant.organisation, 'organisation'],
          [grant.person, from === null ? 'to' : 'cc'],
        ] as const) {
          await client.query(
            `INSERT INTO crm.logged_email_party (tenant_id, email_id, party_id, role)
             VALUES ($1, $2, $3, $4)`,
            [tenantId, emailId, party, role],
          );
          await insert('crm.interaction', {
            tenant_id: tenantId,
            party_id: party,
            kind: 'email',
            occurred_at: sentAt,
            source_module: 'crm',
            summary: subject,
            recorded_by: callum,
            logged_email_id: emailId,
            created_at: filedAt,
          });
        }
        await client.query(
          `INSERT INTO crm.logged_email_record
             (tenant_id, email_id, entity_type, entity_id, matched_by, added_by, added_at)
           VALUES ($1, $2, 'grants.application', $3, 'staff', $4, $5)`,
          [tenantId, emailId, grant.application, callum, filedAt],
        );
      }

      // Aisha wrote to Callum himself, so he put it where the rest of the team and she can see it.
      const grant = await grantOf(writer, 'Low Fellgate Young Carers');
      const visit = longDay(at(VISIT, 12).toISOString().slice(0, 10));
      const [asked, answered] = [at(-7, 9), at(-5, 15)];
      const thread = await insert('app.message_thread', {
        tenant_id: tenantId,
        subject: 'Our visit to your evening club',
        created_at: asked,
        applicant_read_at: asked,
        staff_read_at: new Date(answered.getTime() + HOUR),
      });
      await insert('grants.application_message', {
        tenant_id: tenantId,
        application_id: grant.application,
        thread_id: thread,
        created_at: asked,
      });
      await insert('app.message', {
        tenant_id: tenantId,
        thread_id: thread,
        side: 'staff',
        body:
          `We have ${visit} down for our visit, and would love to meet some of the young carers. ` +
          'What time suits you?',
        author_membership_id: callum,
        created_at: asked,
      });
      const message = await insert('app.message', {
        tenant_id: tenantId,
        thread_id: thread,
        side: 'applicant',
        body:
          `Hi Callum, ${visit} is good. Could you come at half past four? They are at school until ` +
          'four, and the club starts at five, so you would meet them and see how they use the ' +
          'tablets.\n\nCould one of them show you round? She has been practising.',
        author_person_id: grant.person,
        created_at: answered,
      });
      await insert('grants.message_email', {
        tenant_id: tenantId,
        thread_id: thread,
        person_id: grant.person,
        message_id: message,
        header_message_id: `<visit.${grant.application}@mail.example>`,
        from_name: `${grant.given} ${grant.family}`,
        from_address: personEmail(tenant, 'applicants', [grant.given, grant.family]),
        state: 'added',
        held_for: 'dropped',
        received_at: answered,
        decided_by: callum,
        decided_at: answered,
        created_at: answered,
      });
    },
  );
}
