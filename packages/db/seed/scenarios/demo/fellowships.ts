// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's fellowships (#119): people from the coast paid to work
// on something for a year, each hosted by an organisation.
//
//   2025 round: closed sixteen months ago. One fellowship finished, one is
//     paused and past the day they were expected back, one ended early.
//   2026 round: closed four months ago. Two under way, one of them with a
//     review overdue, one awarded and not yet set up, and one declined.
//
// Every person and host is invented (../../synthetic.ts).

import type { Application, Programme, Round } from '../../scenario.ts';
import { fictionalPostcode } from '../../synthetic.ts';
import type { PartWriter } from '../wave1/write.ts';
import { addPerson, personEmail } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY);
const day = (days: number) => at(days).toISOString().slice(0, 10);

const AWARD = 24_000_00;

const form = {
  sections: [
    {
      id: 's_fellowship',
      title: 'Your fellowship',
      fields: [
        {
          id: 'f_title',
          type: 'short_text',
          label: 'What would you work on?',
          required: true,
          maxCharacters: 120,
        },
        {
          id: 'f_summary',
          type: 'long_text',
          label: 'What would you do in the year, and who on the coast would it help?',
          required: true,
          maxWords: 300,
        },
      ],
    },
  ],
};

const templates = {
  accepted: {
    subject: '{{programme_title}}: we would like to offer you a fellowship',
    body: [
      'Dear {{given_name}},',
      '',
      'We are delighted to offer you a fellowship of {{award_amount}} from {{programme_title}} ({{round_title}}). Sign in to see what happens next:',
      '{{portal_link}}',
    ].join('\n'),
  },
  waitlisted: {
    subject: '{{programme_title}}: you are on our reserve list',
    body: [
      'Dear {{given_name}},',
      '',
      'Thank you for applying to {{programme_title}} ({{round_title}}). You are on our reserve list, and we will email you if that changes.',
      '',
      '{{portal_link}}',
    ].join('\n'),
  },
  declined: {
    subject: '{{programme_title}}: our decision',
    body: [
      'Dear {{given_name}},',
      '',
      'Thank you for applying to {{programme_title}} ({{round_title}}). We cannot offer you a fellowship this time. We hope you will apply again.',
      '',
      '{{portal_link}}',
    ].join('\n'),
  },
};

const hosts = {
  museum: ['Hollinsea Maritime Museum', 'registered_charity', 'The Old Customs House', 'Hollinsea'],
  college: ['Brantmoor College', 'other', 'College Road', 'Brantmoor'],
  labs: ['Coldwell Marine Station', 'registered_charity', 'Pier Head', 'Coldwell Staithes'],
} as const;

let postcode = 11_000;

function applicant(
  person: readonly [string, string],
  host: keyof typeof hosts,
  title: string,
  summary: string,
  sent: number,
  decision: Application['decision'],
): Application {
  const [name, legalForm, addressLine1, town] = hosts[host];
  postcode += 37;
  const time = (days: number, clock: string) => `${day(days)}T${clock}`;
  return {
    applicant: person,
    organisation: { name, legalForm, addressLine1, town, postcode: fictionalPostcode(postcode) },
    answers: { f_title: title, f_summary: summary },
    startedAt: time(sent - 12, '18:20'),
    submittedAt: time(sent, '20:15'),
    stage: 'Interviews',
    ...(decision === undefined ? {} : { decision }),
  };
}

const awarded = { outcome: 'accepted', amountMinor: AWARD, released: true } as const;

const round = (title: string, closes: number, applications: readonly Application[]): Round => ({
  title,
  individuals: true,
  opensAt: `${day(closes - 60)}T09:00`,
  closesAt: `${day(closes)}T17:00`,
  timezone: 'Europe/London',
  budgetMinor: 75_000_00,
  awardMinMinor: AWARD,
  awardMaxMinor: AWARD,
  latePolicy: 'refuse',
  stages: [{ name: 'Applications' }, { name: 'Shortlisting' }, { name: 'Interviews' }],
  form,
  applications,
});

const MARA = ['Mara', 'Linton'] as const;
const OWEN = ['Owen', 'Achterberg'] as const;
const ZAINAB = ['Zainab', 'Qureshi'] as const;
const FARAH = ['Farah', 'Nolan'] as const;
const THEO = ['Theo', 'Marsden'] as const;

export const coastFellowships: Programme = {
  kind: 'fellowship',
  title: 'Coast Fellowships',
  summary: 'A paid year for people from the coast to learn, make or research something for it.',
  description:
    'Fellows are paid £24,000 over a year, work with a host organisation on the coast, and have a supervisor there and a mentor from outside it.',
  status: 'closed',
  templates,
  rounds: [
    round('2025', -480, [
      applicant(
        MARA,
        'museum',
        'Songs of the herring fleet',
        'Collect and record the songs families still know from the herring fleet, with the museum, and teach them in three primary schools.',
        -495,
        awarded,
      ),
      applicant(
        OWEN,
        'labs',
        'Mapping the kelp beds',
        'Map the kelp off Coldwell Staithes with the crews who fish there, so they and the marine station agree what is changing.',
        -492,
        awarded,
      ),
      applicant(
        ZAINAB,
        'college',
        'Night classes for shift workers',
        'Design and run digital skills classes at the hours port and care staff can come, and publish the lesson plans.',
        -488,
        awarded,
      ),
    ]),
    round('2026', -125, [
      applicant(
        FARAH,
        'labs',
        'A tide clock for every slipway',
        'Build low-cost tide clocks with young people from four villages and fit one at each slipway.',
        -140,
        awarded,
      ),
      applicant(
        THEO,
        'museum',
        'The colliery in colour',
        'Work with former miners to colour, caption and share four hundred photographs from the Edderby Colliery archive.',
        -133,
        awarded,
      ),
      applicant(
        ['Leila', 'Brandt'],
        'college',
        'Sewing for a warmer town',
        'Set up a repair and sewing workshop at the college where people make thermal curtains for their own homes.',
        -130,
        awarded,
      ),
      applicant(
        ['Callan', 'Frew'],
        'college',
        'A podcast about buses',
        'Make a monthly podcast with bus drivers and passengers.',
        -128,
        { outcome: 'declined', released: true },
      ),
    ]),
  ],
};

interface Plan {
  readonly name: readonly [string, string];
  readonly starts: number;
  readonly firstEnds: number;
  readonly ends: number;
  readonly timePercent?: number;
  readonly supporters: readonly (readonly [person: readonly [string, string], role: string])[];
  /** Title, days from seeding it is due, and when it was held, how it went and staff's note. */
  readonly reviews: readonly (readonly [
    title: string,
    due: number,
    held?: readonly [on: number, outcome: string, note: string],
  ])[];
  readonly changes: readonly {
    readonly kind: string;
    readonly reason: string;
    readonly effective: number;
    readonly back?: number;
    readonly before: number;
    readonly after: number;
  }[];
  /** Quarterly instalments, from the start; those due before today are paid unless the pause or end stopped them. */
  readonly instalments: number;
  readonly paid: number;
}

const plans: readonly Plan[] = [
  {
    name: MARA,
    starts: -430,
    firstEnds: -66,
    ends: -66,
    supporters: [
      [['Joan', 'Everett'], 'supervisor'],
      [['Rafi', 'Daniels'], 'mentor'],
    ],
    reviews: [
      ['Six-month review', -245, [-243, 'on_track', 'Forty songs recorded. Schools booked.']],
      ['Final review', -70, [-68, 'complete', 'Archive handed to the museum with a guide.']],
    ],
    changes: [],
    instalments: 4,
    paid: 4,
  },
  {
    name: OWEN,
    starts: -400,
    firstEnds: -36,
    ends: 60,
    timePercent: 80,
    supporters: [
      [['Birgit', 'Olsen'], 'supervisor'],
      [['Sunil', 'Verma'], 'co_supervisor'],
    ],
    reviews: [
      ['Six-month review', -215, [-210, 'needs_support', 'Survey boat costs more than planned.']],
      ['Second review', -30],
    ],
    changes: [
      { kind: 'extension', reason: 'more_time', effective: -120, before: -36, after: 60 },
      { kind: 'pause', reason: 'agreed_leave', effective: -75, back: -10, before: 60, after: 60 },
    ],
    instalments: 4,
    paid: 3,
  },
  {
    name: ZAINAB,
    starts: -410,
    firstEnds: -46,
    ends: -150,
    supporters: [[['Peter', 'Hume'], 'supervisor']],
    reviews: [['Six-month review', -225, [-224, 'on_track', 'Three courses running, all full.']]],
    changes: [{ kind: 'early_end', reason: 'new_role', effective: -150, before: -46, after: -150 }],
    instalments: 3,
    paid: 3,
  },
  {
    name: FARAH,
    starts: -95,
    firstEnds: 270,
    ends: 270,
    supporters: [
      [['Birgit', 'Olsen'], 'supervisor'],
      [['Grace', 'Oyelaran'], 'mentor'],
    ],
    reviews: [
      ['First review', -9],
      ['Six-month review', 88],
      ['Final review', 270],
    ],
    changes: [],
    instalments: 4,
    paid: 2,
  },
  {
    name: THEO,
    starts: -80,
    firstEnds: 285,
    ends: 285,
    timePercent: 60,
    supporters: [[['Joan', 'Everett'], 'supervisor']],
    reviews: [
      ['First review', 12],
      ['Six-month review', 103],
      ['Final review', 285],
    ],
    changes: [],
    instalments: 4,
    paid: 1,
  },
];

export async function writeFellowships(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const people = new Map<string, string>();
  const personId = async (name: readonly [string, string]) => {
    const key = name.join(' ');
    const known = people.get(key);
    if (known !== undefined) return known;
    const id = await addPerson(writer, name, personEmail(tenant, 'hosts', name));
    people.set(key, id);
    return id;
  };
  for (const plan of plans) {
    const { rows } = await client.query<{ id: string; host: string }>(
      `SELECT a.id, a.host_organisation_id AS host
         FROM grants.application a
         JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
         JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
         JOIN party.person pe ON pe.tenant_id = a.tenant_id AND pe.id = a.applicant_person_id
        WHERE a.tenant_id = $1 AND p.kind = 'fellowship'
          AND pe.given_name = $2 AND pe.family_name = $3`,
      [tenantId, ...plan.name],
    );
    const award = rows[0];
    if (award === undefined) throw new Error(`The demo has no fellowship for ${plan.name[0]}.`);
    const { rows: titles } = await client.query<{ title: string }>(
      "SELECT answers ->> 'f_title' AS title FROM grants.application WHERE id = $1",
      [award.id],
    );
    const fellowship = await insert('grants.fellowship', {
      tenant_id: tenantId,
      application_id: award.id,
      host_organisation_id: award.host,
      title: titles[0]?.title ?? '',
      starts_on: day(plan.starts),
      first_ends_on: day(plan.firstEnds),
      ends_on: day(plan.ends),
      time_percent: plan.timePercent ?? 100,
      cohort: day(plan.starts).slice(0, 4),
      created_by: manager,
      updated_by: manager,
    });
    for (const [name, role] of plan.supporters) {
      await insert('grants.fellowship_person', {
        tenant_id: tenantId,
        fellowship_id: fellowship,
        person_id: await personId(name),
        role,
        starts_on: day(plan.starts),
        created_by: manager,
        updated_by: manager,
      });
    }
    for (const [title, due, held] of plan.reviews) {
      await insert('grants.fellowship_review', {
        tenant_id: tenantId,
        fellowship_id: fellowship,
        title,
        due_on: day(due),
        ...(held === undefined
          ? {}
          : {
              held_on: day(held[0]),
              outcome: held[1],
              note: held[2],
              recorded_by: manager,
              recorded_at: at(held[0]),
            }),
        created_by: manager,
      });
    }
    await backdated(client, [['grants.fellowship_change', 'set_created_at']], async () => {
      for (const [index, change] of plan.changes.entries()) {
        await insert('grants.fellowship_change', {
          tenant_id: tenantId,
          fellowship_id: fellowship,
          position: index + 1,
          kind: change.kind,
          reason: change.reason,
          effective_on: day(change.effective),
          expected_back_on: change.back === undefined ? null : day(change.back),
          ends_on_before: day(change.before),
          ends_on_after: day(change.after),
          created_by: manager,
          created_at: at(change.effective - 14),
        });
      }
    });
    for (let index = 0; index < plan.instalments; index += 1) {
      // What was left to pay when a fellowship paused moved by as long as the pause, and a little over.
      const paused = index >= plan.paid && plan.changes.some(({ kind }) => kind === 'pause');
      const due = plan.starts + index * 91 + (paused ? 116 : 0);
      await insert('grants.payment', {
        tenant_id: tenantId,
        application_id: award.id,
        due_on: day(due),
        amount_minor: AWARD / 4,
        basis: 'liability',
        condition: '',
        paid_on: index < plan.paid ? day(due) : null,
        position: index + 1,
        created_by: manager,
      });
    }
  }
}
