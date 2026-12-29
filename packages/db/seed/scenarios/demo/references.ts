// SPDX-License-Identifier: AGPL-3.0-or-later
//
// References on the Digital Inclusion Fund's last round (ADR 0117). The round
// asks for two referees, so every group named two. Grants asked some of them
// before the panel: most have answered, one has said no, one still has the
// link in their inbox, and the rest were never asked. The questions are the
// four that ship.

import { createHash } from 'node:crypto';

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const PROGRAMME = 'Digital Inclusion Fund';
const ROUND = 'Autumn 2026';

/** As they ship: apps/api/src/modules/references-demo.test.ts keeps the two the same. */
export const REFERENCE_QUESTIONS = [
  'How do you know them, and for how long?',
  'What have you seen them do well?',
  'Would you trust them to look after a grant and do what they say they will?',
  'Is there anything else we should know?',
] as const;

interface Referee {
  readonly name: string;
  readonly at: string;
  readonly capacity: string;
  /** The applicant wants to tell them before anybody writes. */
  readonly first?: true;
  /** Asked this many days ago, answered this many days after, and in how many emails. */
  readonly asked?: readonly [ago: number, after: number | null, asks: number];
  /** What they said to each question, or nothing if they would rather not. */
  readonly said?: readonly [string, string, string, string];
}

/** Who each group named. The rest name the two in EVERYBODY_ELSE, by turn. */
export const NAMED: Readonly<Record<string, readonly [Referee, Referee]>> = {
  'Low Fellgate Youth Project': [
    {
      name: 'Harriet Boothroyd',
      at: 'harriet.boothroyd@fellgate-academy.example',
      capacity: 'Head of year at the school most of our members go to',
      asked: [20, 3, 1],
      said: [
        'Seven years. I send them the young people who find a school building hard to be in.',
        'They keep turning up. A lad I had given up on has been going on Tuesdays for two years, and now he runs the sound desk.',
        'Yes. They will need a second adult on the bus nights, and I have told them so.',
        'Pay for the driver as well as the bus. It is always the driver.',
      ],
    },
    {
      name: 'Mustafa Demir',
      at: 'mustafa@demir-motors.example',
      capacity: 'Garage owner who has lent us a van since 2023',
      asked: [6, null, 2],
    },
  ],
  'Coldwell Staithes Men in Sheds': [
    {
      name: 'Dr Eleanor Finch',
      at: 'eleanor.finch@staithes-surgery.example',
      capacity: 'GP who refers patients to us',
      asked: [22, 6, 1],
      said: [
        'Since it opened. I am one of three doctors who suggest it to people.',
        'They notice when someone stops coming, and they go round. That is rarer than it sounds.',
        'I believe so. The laser cutter worries me slightly, and they had an answer about training before I had finished asking.',
        'No.',
      ],
    },
    {
      name: 'Councillor Neil Hartley',
      at: 'neil.hartley@coldwell-council.example',
      capacity: 'Ward councillor',
      asked: [22, 2, 1],
    },
  ],
  'Hollinsea Deaf Club': [
    {
      name: 'Yvonne Tasker',
      at: 'yvonne.tasker@signpost-interpreters.example',
      capacity: 'Interpreter at our meetings',
      first: true,
      asked: [19, 8, 2],
      said: [
        'About twelve years, first as an interpreter and then as a friend of the club.',
        'Everything is planned in sign language first and written down afterwards, so nobody is catching up.',
        'Yes, if the tutors are Deaf or sign well. They know this and have two in mind.',
        'They are too polite about how often they have been let down by booked interpreters. Budget for a stand-in.',
      ],
    },
    {
      name: 'Colin Marsh',
      at: 'colin.marsh@hollinsea-library.example',
      capacity: 'Library manager, where we ran our first classes',
    },
  ],
  'Brantmoor Digital Den': [
    {
      name: 'Angela Whitlock',
      at: 'angela.whitlock@brantmoor-housing.example',
      capacity: 'Neighbourhood manager at the housing association',
      asked: [34, 4, 1],
      said: [
        'Four years. They set up in a flat we could not let.',
        'They fix a laptop with the person watching, so the person can do it next time.',
        'Yes. They have outgrown the flat and we are finding them something bigger.',
        'Jordan does a great deal of it. I would ask who does it when Jordan is away.',
      ],
    },
    {
      name: 'Samir Haddad',
      at: 'samir.haddad@moorside-college.example',
      capacity: 'Tutor who sends us students on placement',
    },
  ],
};

const EVERYBODY_ELSE: readonly Referee[] = [
  {
    name: 'Rosemary Tunstall',
    at: 'rosemary.tunstall@coastal-volunteers.example',
    capacity: 'Development worker at the volunteer centre',
  },
  {
    name: 'Gwen Ashdown',
    at: 'gwen.ashdown@fells-credit.example',
    capacity: 'Runs the savings desk in our building',
    first: true,
  },
  {
    name: 'Father Declan Moody',
    at: 'declan.moody@st-brides.example',
    capacity: 'Parish priest, and our landlord',
  },
  {
    name: 'Pritpal Gill',
    at: 'pritpal.gill@moor-road-school.example',
    capacity: 'Deputy head at the primary school',
  },
  {
    name: 'Olwen Preece',
    at: 'olwen.preece@harbour-arts.example',
    capacity: 'Shared a project with us last year',
  },
];

export async function writeReferences(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const { rows: applications } = await client.query<{
    id: string;
    round_id: string;
    organisation: string;
    applicant: string;
    submitted_at: Date;
  }>(
    `SELECT a.id, a.round_id, o.name AS organisation, m.id AS applicant, a.submitted_at
       FROM grants.application a
       JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
       JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
       JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
       JOIN party.person n ON n.tenant_id = a.tenant_id AND n.id = a.applicant_person_id
       JOIN app.membership m ON m.tenant_id = a.tenant_id AND m.user_id = n.user_id
      WHERE a.tenant_id = $1 AND p.title = $2 AND r.title = $3 AND a.submitted_at IS NOT NULL
      ORDER BY a.submitted_at`,
    [tenantId, PROGRAMME, ROUND],
  );
  const [first] = applications;
  if (first === undefined) throw new Error(`The demo has no applications to ${PROGRAMME}.`);
  await client.query(
    `INSERT INTO grants.round_entry (tenant_id, round_id, referees_wanted, created_by, updated_by)
     VALUES ($1, $2, 2, $3, $3)
     ON CONFLICT (tenant_id, round_id) DO UPDATE SET referees_wanted = 2`,
    [tenantId, first.round_id, manager],
  );

  await backdated(
    client,
    [
      ['grants.named_referee', 'set_created_at'],
      ['grants.reference', 'set_created_at'],
      ['grants.reference', 'set_updated_at'],
      ['grants.reference_answer', 'set_created_at'],
      ['grants.reference_answer', 'set_updated_at'],
    ],
    async () => {
      for (const [turn, application] of applications.entries()) {
        const others = [turn, turn + 2].flatMap(
          (at) => EVERYBODY_ELSE[at % EVERYBODY_ELSE.length] ?? [],
        );
        for (const referee of NAMED[application.organisation] ?? others) {
          const { name, at: email, capacity, asked, said } = referee;
          await insert('grants.named_referee', {
            tenant_id: tenantId,
            application_id: application.id,
            name,
            email,
            capacity,
            ask_first: referee.first === true,
            created_at: new Date(application.submitted_at.getTime() - 2 * DAY),
            created_by: application.applicant,
          });
          if (asked === undefined) continue;
          const [ago, after, asks] = asked;
          const askedAt = new Date(Date.now() - ago * DAY);
          const answeredAt = after === null ? null : new Date(askedAt.getTime() + after * DAY);
          const id = await insert('grants.reference', {
            tenant_id: tenantId,
            application_id: application.id,
            name,
            email,
            capacity,
            // A key nobody holds, so the demo has no link that works.
            token_hash: createHash('sha256').update(`${application.id} ${email}`).digest(),
            asked_at: askedAt,
            asks,
            expires_at: new Date(askedAt.getTime() + 21 * DAY),
            created_at: new Date(askedAt.getTime() - (asks - 1) * 7 * DAY),
            created_by: manager,
            updated_at: answeredAt ?? askedAt,
            updated_by: manager,
          });
          for (const [position, question] of REFERENCE_QUESTIONS.entries()) {
            await insert('grants.reference_answer', {
              tenant_id: tenantId,
              reference_id: id,
              position,
              question,
              answer: said?.[position] ?? '',
              created_at: askedAt,
              updated_at: answeredAt ?? askedAt,
            });
          }
          if (answeredAt === null) continue;
          await client.query(
            `UPDATE grants.reference SET status = $2, token_hash = NULL, answered_at = $3
              WHERE id = $1`,
            [id, said === undefined ? 'declined' : 'given', answeredAt],
          );
        }
      }
    },
  );
}
