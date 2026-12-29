// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's desk work on its applications (ADR 0051), written after
// its grants rows in the same transaction: labels and who owns each
// application, notes staff left on them, and conversations with a few
// applicants. Every time is counted from the day the seed runs, as in
// hollinsea.ts. These tables stamp their own times on insert, as the API
// writes them; the seed turns those triggers off for its own transaction
// (backdated()), so a conversation reads in the order it happened. It also gives
// the funder its logo (an invented mark, hollinsea-logo.png) and the
// publisher details its 360Giving data would go out under, with an
// identifier in no real register.

import { readFileSync } from 'node:fs';

import type pg from 'pg';

import type { PartWriter } from '../wave1/write.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** `days` from seeding, at `hour` o'clock UTC. */
const at = (days: number, hour: number) =>
  new Date(new Date(Date.now() + days * DAY).setUTCHours(hour, 0, 0, 0));

type Colour = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const labels: readonly (readonly [name: string, colour: Colour, groups: readonly string[]])[] = [
  [
    'Strong bid',
    'success',
    ['Low Fellgate Youth Project', 'Coldwell Staithes Men in Sheds', 'Hollinsea Makerspace'],
  ],
  ['Budget query', 'warning', ['Brantmoor Enterprise Hub', 'Edderby Colliery Welfare Hall']],
  [
    'Due diligence visit',
    'info',
    ['Edderby Colliery Learning Partnership', 'Coldwell Staithes Men in Sheds'],
  ],
  [
    'Rural village',
    'neutral',
    ['Kettlewick Library Friends', 'Edderby Colliery Welfare Hall', 'Kettlewick Credit Union'],
  ],
  [
    'Young people',
    'info',
    ['Low Fellgate Youth Project', 'Hollinsea Sea Cadets', 'Coldwell Staithes Coastal Rangers'],
  ],
  ['First-time applicant', 'neutral', ['Pit Lane Women in Engineering', 'Hollinsea Deaf Club']],
];

/** Who owns which group's application: the programme manager, or the officer for small grants. */
const owners: Readonly<Record<string, 'manager' | 'officer'>> = {
  'Low Fellgate Youth Project': 'manager',
  'Coldwell Staithes Men in Sheds': 'manager',
  'Brantmoor Parents Forum': 'officer',
  'Kettlewick Credit Union': 'officer',
  'Hollinsea Deaf Club': 'officer',
  'Edderby Colliery Learning Partnership': 'manager',
  'Low Fellgate Allotment Society': 'officer',
  'Hollinsea Sea Cadets': 'manager',
  'Brantmoor Enterprise Hub': 'manager',
  'Hollinsea Makerspace': 'officer',
  // Funded groups, so the grants register and each grant name a grants officer.
  'Brantmoor Digital Den': 'manager',
  'Hollinsea Men’s Shed': 'officer',
  'Coldwell Staithes Mission Hall Trust': 'manager',
  'Brantmoor Women’s Network': 'officer',
  'Low Fellgate Young Carers': 'officer',
  'Coldwell Coders': 'manager',
  'Staithes Tidal Energy Club': 'officer',
};

/** Notes staff left, by group: who, days from seeding, and what. */
const notes: Readonly<
  Record<string, readonly (readonly [who: 'manager' | 'officer', days: number, body: string])[]>
> = {
  'Edderby Colliery Welfare Hall': [
    [
      'manager',
      -33,
      'Sent a day after the round closed. The hall says its broadband dropped on the closing afternoon; I have asked for the router log. Taking it to assessment unless panel objects.',
    ],
  ],
  'Low Fellgate Youth Project': [
    [
      'manager',
      -30,
      'Fellgate Housing Association have confirmed their £2,000 in writing. Northern Coast Community Trust decide in January.',
    ],
    ['officer', -12, 'Checked the minibus insurance and driver checks. All in order.'],
  ],
  'Coldwell Staithes Men in Sheds': [
    [
      'officer',
      -12,
      'Video visit done: the boathouse wiring needs upgrading before the laser cutter goes in, and that is in the budget.',
    ],
  ],
  'Brantmoor Enterprise Hub': [
    [
      'manager',
      -4,
      'Mentor coordinator is £3,600 for six months: is this a new post or existing staff time? Messaged Daniel to ask.',
    ],
  ],
  'Edderby Colliery Learning Partnership': [
    [
      'manager',
      -30,
      'Panel agreed the full £12,000. Hold the release until the due diligence write-up is in.',
    ],
    ['officer', -20, 'Partnership agreement with the college still unsigned. Chased.'],
  ],
  'Coldwell Staithes Gaming Collective': [
    [
      'manager',
      -28,
      'Declined at panel: need not evidenced and most of the budget is equipment for the company’s own premises. Offered a call to talk through the feedback.',
    ],
  ],
  'Hollinsea Sea Cadets': [
    [
      'manager',
      -6,
      'Waiting for panel next week. Both assessors positive; worth asking whether the port will confirm the site visits.',
    ],
  ],
  'Kettlewick Library Friends': [
    [
      'officer',
      -38,
      'Unincorporated group: constitution seen, two unrelated signatories on the account.',
    ],
  ],
};

/** Conversations, by group: what each is about, and each message's side, days from seeding, hour and text. */
const threads: Readonly<
  Record<
    string,
    {
      readonly subject: string;
      readonly messages: readonly (readonly [
        side: 'applicant' | 'staff',
        days: number,
        hour: number,
        body: string,
      ])[];
      /** Whether staff have read the latest message. */
      readonly staffRead: boolean;
    }
  >
> = {
  'Brantmoor Digital Den': {
    subject: 'Your first progress report',
    messages: [
      [
        'staff',
        -30,
        10,
        'Congratulations again on the award. Your first quarterly progress report is due in about a fortnight: numbers of laptops lent, lessons given, and a few words from families if you can.',
      ],
      [
        'applicant',
        -29,
        19,
        'Thank you! Can the report include photos of the lending sessions, or should those go separately?',
      ],
      [
        'staff',
        -28,
        9,
        'Photos are lovely, as long as families have agreed. Attach them to the report.',
      ],
      [
        'staff',
        -5,
        11,
        'Just checking in: the first report is now over a week overdue. Could you send it by the end of next week?',
      ],
      [
        'applicant',
        -4,
        20,
        'Sorry, it has been a busy term. The numbers are ready and the photos are on the way. You will have it by Friday.',
      ],
    ],
    staffRead: false,
  },
  'Edderby Colliery Welfare Hall': {
    subject: 'Our late application',
    messages: [
      [
        'applicant',
        -34,
        18,
        'Our broadband went down on the closing afternoon and we could only send the form this morning. Is it still considered?',
      ],
      [
        'staff',
        -33,
        10,
        'Thanks for letting us know. This round accepts late applications and flags them for the panel. Could you send a screenshot of your router log from that afternoon?',
      ],
      ['applicant', -32, 14, 'Done, sent to the grants inbox just now.'],
    ],
    staffRead: true,
  },
  'Brantmoor Enterprise Hub': {
    subject: 'A question about your budget',
    messages: [
      [
        'staff',
        -4,
        12,
        'A quick question on your budget: is the mentor coordinator a new post, or time from an existing member of staff?',
      ],
      [
        'applicant',
        -3,
        16,
        'Existing staff: our business adviser will spend two days a week on it, and we will backfill her client work with a sessional adviser.',
      ],
    ],
    staffRead: false,
  },
  'Coldwell Staithes Gaming Collective': {
    subject: 'Feedback on your application',
    messages: [
      [
        'staff',
        -30,
        10,
        'I am sorry we could not fund the gaming nights this time. The panel liked the idea, but wanted more evidence that local young people would come, such as numbers from your taster sessions or a letter from the youth club. They also felt most of the budget went on equipment for your own premises rather than on sessions. Happy to talk it through on a call if that helps.',
      ],
      [
        'applicant',
        -29,
        18,
        'Thanks for the honest feedback. A call would be great. We are thinking about the Young Makers Fund next: would a smaller ask with more sessions suit that better?',
      ],
      [
        'staff',
        -28,
        11,
        'It could well do. Young Makers funds sessions run by young people themselves, so show who will lead them. I have put a call in for Thursday at 2pm.',
      ],
    ],
    staffRead: true,
  },
  'Low Fellgate Youth Project': {
    subject: 'Transport costs in the budget',
    messages: [
      [
        'applicant',
        -54,
        15,
        'Before we send it: can the minibus driver and fuel be in the budget, or do you count that as running costs?',
      ],
      [
        'staff',
        -54,
        17,
        'Yes, transport that lets people take part is eligible. List it as travel and transport.',
      ],
    ],
    staffRead: true,
  },
};

/** Aidan looks after the smaller grants: a second programme manager. */
export const OFFICER = ['Aidan', 'Whitfield'] as const;

/** A staff member's membership, by name. */
export function staffMember(
  { tenant, written }: PartWriter,
  [given, family]: readonly [string, string],
) {
  const index = tenant.staff.findIndex(([g, f]) => g === given && f === family);
  const id = written['app.membership']?.[index];
  if (index < 0 || id === undefined) throw new Error(`${tenant.name} has no ${given} ${family}.`);
  return id;
}

/** Turn off a table's insert time stamp for this transaction while `write` runs. */
export async function backdated(
  client: pg.ClientBase,
  triggers: readonly (readonly [table: string, trigger: string])[],
  write: () => Promise<void>,
): Promise<void> {
  const name = (table: string) =>
    table
      .split('.')
      .map((part) => client.escapeIdentifier(part))
      .join('.');
  for (const [table, trigger] of triggers) {
    await client.query(
      `ALTER TABLE ${name(table)} DISABLE TRIGGER ${client.escapeIdentifier(trigger)}`,
    );
  }
  await write();
  for (const [table, trigger] of triggers) {
    await client.query(
      `ALTER TABLE ${name(table)} ENABLE TRIGGER ${client.escapeIdentifier(trigger)}`,
    );
  }
}

export async function writeDesk(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const staff = {
    manager: writer.member('programme_manager'),
    officer: staffMember(writer, OFFICER),
  };

  const { rows } = await client.query<{
    id: string;
    name: string;
    applicant_person_id: string;
    submitted_at: Date;
  }>(
    `SELECT a.id, o.name, a.applicant_person_id, a.submitted_at
       FROM grants.application a
       JOIN party.organisation o ON o.id = a.organisation_id
      WHERE a.status <> 'draft'`,
  );
  const applications = new Map(rows.map((row) => [row.name, row]));

  const application = (name: string) => {
    const found = applications.get(name);
    if (found === undefined) throw new Error(`The demo funder has no application from ${name}.`);
    return found;
  };

  await backdated(
    client,
    [
      ['party.organisation_snapshot', 'take_organisation_snapshot'],
      ['grants.application_label', 'set_added_at'],
      ['grants.application_owner', 'set_assigned_at'],
      ['app.note', 'set_created_at'],
      ['grants.application_note', 'set_created_at'],
      ['app.message_thread', 'set_created_at'],
      ['app.message', 'set_created_at'],
      ['grants.application_message', 'set_created_at'],
    ],
    async () => {
      // What the organisation's details were when each application was sent, as
      // the API records them on submitting.
      await client.query(
        `WITH taken AS (
         INSERT INTO party.organisation_snapshot
                (tenant_id, organisation_id, name, legal_form, address_line1, address_town,
                 address_postcode, address_country_code, website, identifiers, taken_by, taken_at)
         SELECT a.tenant_id, a.organisation_id, o.name, o.legal_form, o.address_line1,
                o.address_town, o.address_postcode, o.address_country_code, a.answers ->> 'f_site', '[]'::jsonb,
                a.created_by, a.submitted_at
           FROM grants.application a
           JOIN party.organisation o ON o.id = a.organisation_id
          WHERE a.status = 'submitted'
         RETURNING id, organisation_id, taken_at
       )
       UPDATE grants.application a
          SET organisation_snapshot_id = taken.id
         FROM taken
        WHERE a.status = 'submitted' AND a.organisation_id = taken.organisation_id`,
      );

      for (const [name, colour, groups] of labels) {
        const labelId = await insert('grants.label', {
          tenant_id: tenantId,
          name,
          colour,
          created_by: staff.manager,
          updated_by: staff.manager,
        });
        for (const group of groups) {
          const { id, submitted_at } = application(group);
          await insert('grants.application_label', {
            tenant_id: tenantId,
            application_id: id,
            label_id: labelId,
            added_by: staff.manager,
            added_at: new Date(submitted_at.getTime() + 2 * DAY),
          });
        }
      }

      for (const [group, who] of Object.entries(owners)) {
        const { id, submitted_at } = application(group);
        await insert('grants.application_owner', {
          tenant_id: tenantId,
          application_id: id,
          membership_id: staff[who],
          assigned_by: staff.manager,
          assigned_at: new Date(submitted_at.getTime() + DAY),
        });
      }

      for (const [group, entries] of Object.entries(notes)) {
        for (const [who, days, body] of entries) {
          const created = at(days, 14);
          const noteId = await insert('app.note', {
            tenant_id: tenantId,
            body,
            author_id: staff[who],
            created_at: created,
          });
          await insert('grants.application_note', {
            tenant_id: tenantId,
            note_id: noteId,
            application_id: application(group).id,
            created_at: created,
          });
        }
      }

      for (const [group, { subject, messages, staffRead }] of Object.entries(threads)) {
        const { id, applicant_person_id } = application(group);
        const times = messages.map(([, days, hour]) => at(days, hour));
        const first = times[0] ?? at(0, 9);
        const last = times.at(-1) ?? first;
        const lastSide = messages.at(-1)?.[0];
        const lastStaff = times.filter((_, index) => messages[index]?.[0] === 'staff').at(-1);
        const lastApplicant = times
          .filter((_, index) => messages[index]?.[0] === 'applicant')
          .at(-1);
        const threadId = await insert('app.message_thread', {
          tenant_id: tenantId,
          subject,
          // Each side has read everything up to its own last message, staff
          // the applicant's too where staffRead says so.
          applicant_read_at:
            lastSide !== 'staff'
              ? new Date(last.getTime() + HOUR)
              : lastApplicant === undefined
                ? null
                : new Date(lastApplicant.getTime() + HOUR),
          staff_read_at:
            lastSide === 'staff' || staffRead
              ? new Date(last.getTime() + HOUR)
              : lastStaff === undefined
                ? null
                : new Date(lastStaff.getTime() + HOUR),
          created_at: first,
        });
        await insert('grants.application_message', {
          tenant_id: tenantId,
          application_id: id,
          thread_id: threadId,
          created_at: first,
        });
        for (const [index, [side, , , body]] of messages.entries()) {
          await insert('app.message', {
            tenant_id: tenantId,
            thread_id: threadId,
            side,
            body,
            author_membership_id: side === 'staff' ? staff.manager : null,
            author_person_id: side === 'applicant' ? applicant_person_id : null,
            created_at: times[index],
          });
        }
      }
    },
  );
}

/** The funder's logo and its 360Giving publisher details, as its administrator would set them. */
export async function writeFunderDetails(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const admin = writer.member('tenant_admin');
  const logo = readFileSync(new URL('./hollinsea-logo.png', import.meta.url));
  await client.query(
    "UPDATE app.tenant_theme SET logo = $1, logo_type = 'image/png', updated_by = $2 WHERE tenant_id = $3",
    [logo, admin, tenantId],
  );
  await insert('grants.publisher_setting', {
    tenant_id: tenantId,
    // XI is no country, so this matches no organisation in any real register.
    funder_identifier: 'XI-DEMO-HOLLINSEA',
    funder_name: writer.tenant.name,
    identifier_prefix: '360G-hollinsea-demo',
    created_by: admin,
    updated_by: admin,
  });
}
