// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The hosted demo's funder (ADR 0051): Hollinsea Community Foundation, an
// invented charity on an invented stretch of the North East coast, which
// funds social cohesion and inclusive growth through technology and
// education. Hollinsea, Brantmoor, Coldwell Staithes, Low Fellgate,
// Kettlewick and Edderby Colliery are made-up places; every group and person
// is invented, every address ends in .example and every postcode is
// fictional (../../synthetic.ts).
//
// Its work is in flight whenever the seed runs, since every time is counted
// from the day it runs:
//
//   Digital Inclusion Fund, Autumn 2026: closed five weeks ago. Two
//     applications in Intake (one late, flagged), one withdrawn, five in
//     Assessment with reviews submitted, half done and not started, five at
//     Panel, past assessment: two decisions released (an award and a
//     decline), two recorded but not released, one waiting for the panel.
//   Skills for Tomorrow Fund, Winter 2026: open, closing in five days, seven
//     applications sent and three drafts, one of them from Jordan Heslop,
//     whose Digital Inclusion award has been released.
//   Young Makers Fund: a draft programme whose round opens in three weeks.
//
// demo-part.ts adds what grants alone does not: contact history in crm and
// monitoring visits in assure, some with follow-ups overdue.

import { communitySpacesFund } from '../../configured.ts';
import type { Application, Criterion, Round } from '../../scenario.ts';
import { fictionalPostcode } from '../../synthetic.ts';
import type { Wave1Tenant } from '../wave1/write.ts';

const DAY = 86_400_000;

/** A wall-clock time `days` from the day the seed runs, to the minute. */
export const fromSeeding = (days: number, time: string) =>
  `${new Date(Date.now() + days * DAY).toISOString().slice(0, 10)}T${time}`;

const form = (minMinor: number, maxMinor: number, hint: string) => ({
  sections: [
    {
      id: 's_project',
      title: 'Your project',
      fields: [
        {
          id: 'f_title',
          type: 'short_text',
          label: 'Project name',
          required: true,
          maxCharacters: 120,
        },
        {
          id: 'f_summary',
          type: 'long_text',
          label: 'What will you do, and who will it help?',
          required: true,
          maxCharacters: 2000,
        },
        {
          id: 'f_amount',
          type: 'currency',
          label: 'How much are you asking for?',
          hint,
          required: true,
          minMinor,
          maxMinor,
        },
      ],
    },
  ],
});

const criteria: readonly Criterion[] = [
  {
    label: 'Need and reach',
    guidance:
      'Does the group show who is missing out, and how the project will reach them where they are?',
    weight: 3,
  },
  {
    label: 'Lasting skills',
    guidance:
      'Will people come away able to do something they could not before, and keep doing it?',
    weight: 2,
  },
  {
    label: 'Bringing people together',
    guidance:
      'Does the project mix people who would not otherwise meet: ages, backgrounds, neighbourhoods?',
    weight: 2,
  },
];

const stages = [{ name: 'Intake' }, { name: 'Assessment', criteria }, { name: 'Panel' }];

const TOM = ['Tom', 'Charlton'] as const;
const GRACE = ['Grace', 'Milburn'] as const;
const DEV = ['Dev', 'Ramsay'] as const;

const towns = [
  'Hollinsea',
  'Brantmoor',
  'Coldwell Staithes',
  'Low Fellgate',
  'Kettlewick',
  'Edderby Colliery',
];

let postcode = 7_000;

/** An application: who, for which group, and what, with the rest left to `extra`. */
function apply(
  applicant: readonly [string, string],
  group: readonly [name: string, legalForm: string, street: string, town: number],
  project: readonly [title: string, summary: string, pounds: number],
  extra: Partial<Application> & Pick<Application, 'startedAt' | 'stage'>,
): Application {
  const [name, legalForm, street, town] = group;
  const [title, summary, pounds] = project;
  postcode += 37;
  return {
    applicant,
    organisation: {
      name,
      legalForm,
      addressLine1: street,
      town: towns[town] ?? 'Hollinsea',
      postcode: fictionalPostcode(postcode),
    },
    answers: {
      f_title: title,
      f_summary: summary,
      f_amount: { amountMinor: pounds * 100, currency: 'GBP' },
    },
    ...extra,
  };
}

/** Sent `days` from seeding, started a week before. */
const sent = (days: number, stage = 'Intake') => ({
  startedAt: fromSeeding(days - 7, '19:10'),
  submittedAt: fromSeeding(days, '21:45'),
  stage,
});

const JORDAN = ['Jordan', 'Heslop'] as const;
const DIGITAL_DEN = [
  'Brantmoor Digital Den',
  'charitable_incorporated_organisation',
  '3 Pit Row',
  1,
] as const;

const digitalInclusion: Round = {
  title: 'Autumn 2026',
  opensAt: fromSeeding(-75, '09:00'),
  closesAt: fromSeeding(-35, '17:00'),
  timezone: 'Europe/London',
  budgetMinor: 120_000_00,
  awardMinMinor: 2_000_00,
  awardMaxMinor: 15_000_00,
  latePolicy: 'accept_and_flag',
  stages,
  form: form(2_000_00, 15_000_00, 'Between £2,000 and £15,000.'),
  reviewers: [TOM, GRACE, DEV],
  applications: [
    apply(
      ['Shona', 'Craggs'],
      ['Kettlewick Library Friends', 'unincorporated_group', 'The Old Reading Room', 4],
      [
        'Tablets and tea',
        'Weekly drop-ins where older residents learn to video call family, book appointments and spot scams, with volunteers from the sixth form.',
        4_200,
      ],
      sent(-40),
    ),
    apply(
      ['Kyle', 'Bainbridge'],
      ['Edderby Colliery Welfare Hall', 'registered_charity', 'Welfare Road', 5],
      [
        'Hall wifi and a laptop library',
        'Fast wifi for the hall and twenty laptops people can borrow for job searches, college work and benefit claims.',
        9_800,
      ],
      // Sent a day after the round closed: accepted and flagged.
      sent(-34),
    ),
    apply(
      ['Amira', 'Saleh'],
      ['Hollinsea Women Online', 'community_interest_company', '12 Quay Street', 0],
      [
        'Confident online',
        'Digital skills in Arabic, Kurdish and English for women new to the town, run with the college and the mosque.',
        6_500,
      ],
      { ...sent(-50), withdrawnAt: fromSeeding(-45, '10:20') },
    ),
    apply(
      ['Liam', 'Dodds'],
      ['Low Fellgate Youth Project', 'registered_charity', 'Fellgate Community Centre', 3],
      [
        'Code club after school',
        'Two evenings a week of coding and robotics for 11 to 16 year olds, with a hot meal and a bus home.',
        11_000,
      ],
      {
        ...sent(-52, 'Assessment'),
        reviews: [
          {
            reviewer: TOM,
            scores: [
              [5, 'The estate has no other evening provision and the school backs it.'],
              [4, 'A clear progression to the college taster days.'],
              [4, 'Mixes the two ends of the estate, which do not usually meet.'],
            ],
            submitted: true,
          },
          {
            reviewer: GRACE,
            scores: [
              [4, 'Good evidence from the youth survey.'],
              [3, 'Would like to see how they keep volunteers.'],
            ],
          },
        ],
      },
    ),
    apply(
      ['Ellen', 'Forster'],
      ['Coldwell Staithes Men in Sheds', 'unincorporated_group', 'The Boathouse', 2],
      [
        '3D printing in the shed',
        'A 3D printer and a laser cutter, with sessions where retired fitters teach design to young people from the training centre.',
        7_400,
      ],
      {
        ...sent(-44, 'Assessment'),
        reviews: [
          {
            reviewer: DEV,
            scores: [
              [3, 'Need is described rather than shown.'],
              [5, 'Real, transferable skills, taught by people who used them.'],
              [5, 'Two generations working side by side.'],
            ],
            submitted: true,
          },
          {
            reviewer: TOM,
            scores: [
              [4, 'Clear who it is for.'],
              [4, 'Sessions are well planned.'],
              [5, 'The heart of the bid.'],
            ],
            submitted: true,
          },
        ],
      },
    ),
    apply(
      ['Priya', 'Nair'],
      ['Brantmoor Parents Forum', 'unincorporated_group', 'Brantmoor Primary School', 1],
      [
        'Family maths nights',
        'Parents and children learn maths together through games, with crèche places and interpreters.',
        3_600,
      ],
      { ...sent(-41, 'Assessment'), reviews: [{ reviewer: GRACE, scores: [] }] },
    ),
    apply(
      ['Gary', 'Lumsden'],
      ['Kettlewick Credit Union', 'community_benefit_society', '8 Market Place', 4],
      [
        'Money skills online',
        'Short online courses on budgeting apps and safe banking, with one-to-one help in the branch.',
        5_000,
      ],
      {
        ...sent(-39, 'Assessment'),
        reviews: [{ reviewer: DEV, scores: [[4, 'Strong local partnerships.']] }],
      },
    ),
    apply(
      ['Rosie', 'Tait'],
      ['Hollinsea Deaf Club', 'registered_charity', '41 Sea View Terrace', 0],
      [
        'Captioned and connected',
        'Training in captioning and video relay tools, so members can use online services without a go-between.',
        4_800,
      ],
      sent(-37, 'Assessment'),
    ),
    apply(
      JORDAN,
      DIGITAL_DEN,
      [
        'Refurbished laptops for families',
        'Collect, wipe and refurbish donated laptops, then lend them with a first lesson to families without a computer at home.',
        8_500,
      ],
      {
        ...sent(-60, 'Panel'),
        decision: { outcome: 'accepted', amountMinor: 8_500_00, released: true },
      },
    ),
    apply(
      ['Mark', 'Hedley'],
      ['Coldwell Staithes Gaming Collective', 'community_interest_company', '2 Harbour Lane', 2],
      [
        'Esports league',
        'A local esports league with coaching for young people, using the collective’s own gaming room.',
        14_000,
      ],
      {
        ...sent(-48, 'Panel'),
        decision: { outcome: 'declined', released: true },
      },
    ),
    apply(
      ['Fatima', 'Begum'],
      [
        'Edderby Colliery Learning Partnership',
        'charitable_incorporated_organisation',
        '6 Pit Lane',
        5,
      ],
      [
        'Bridge to college',
        'Maths and digital skills for adults who left school without qualifications, leading to college places.',
        12_000,
      ],
      {
        ...sent(-55, 'Panel'),
        decision: { outcome: 'accepted', amountMinor: 12_000_00 },
      },
    ),
    apply(
      ['Sophie', 'Marley'],
      ['Low Fellgate Allotment Society', 'unincorporated_group', 'Allotment Lane', 3],
      [
        'Sensors in the soil',
        'Soil and weather sensors with a schools programme on data and growing food.',
        5_500,
      ],
      {
        ...sent(-46, 'Panel'),
        decision: { outcome: 'waitlisted' },
      },
    ),
    apply(
      ['Owen', 'Proudlock'],
      ['Hollinsea Sea Cadets', 'registered_charity', 'The Quay', 0],
      [
        'Navigation and drones',
        'GPS, charting and drone skills for cadets, leading to recognised qualifications.',
        6_000,
      ],
      {
        ...sent(-42, 'Panel'),
      },
    ),
  ],
};

const skillsForTomorrow: Round = {
  title: 'Winter 2026',
  opensAt: fromSeeding(-20, '09:00'),
  closesAt: fromSeeding(5, '17:00'),
  timezone: 'Europe/London',
  budgetMinor: 150_000_00,
  awardMinMinor: 1_000_00,
  awardMaxMinor: 10_000_00,
  latePolicy: 'refuse',
  stages,
  form: form(1_000_00, 10_000_00, 'Between £1,000 and £10,000.'),
  applications: [
    apply(
      ['Hannah', 'Pattison'],
      ['Hollinsea Makerspace', 'community_interest_company', 'Unit 4, Quayside Works', 0],
      [
        'Saturday electronics',
        'Saturday electronics and soldering for families, with kits to take home.',
        4_000,
      ],
      sent(-15),
    ),
    apply(
      ['Daniel', 'Oyelaran'],
      ['Brantmoor Enterprise Hub', 'company_limited_by_guarantee', '20 Station Road', 1],
      [
        'Start-up bootcamp',
        'An eight-week course in starting a business online, with mentors from local firms.',
        9_500,
      ],
      sent(-12),
    ),
    apply(
      ['Chloe', 'Wardle'],
      ['Coldwell Staithes Primary PTA', 'unincorporated_group', 'School Lane', 2],
      ['Science club kits', 'Kits and training so parents can run a weekly science club.', 2_200],
      sent(-10),
    ),
    apply(
      ['Imran', 'Akhtar'],
      ['Kettlewick Mosque Education Trust', 'registered_charity', '15 Mill Street', 4],
      [
        'Homework and coding club',
        'A homework club with coding sessions, open to every child in the street.',
        6_800,
      ],
      sent(-8),
    ),
    apply(
      ['Beth', 'Robson'],
      ['Low Fellgate Community Café', 'community_interest_company', '1 Fellgate Parade', 3],
      [
        'Barista to business',
        'Barista and till-system training for young people out of work, with paid placements.',
        8_000,
      ],
      sent(-6),
    ),
    apply(
      ['Ian', 'Scorer'],
      ['Edderby Colliery Brass Band', 'registered_charity', 'Band Room, Front Street', 5],
      [
        'Music tech for the band',
        'Recording and music software sessions so young band members can produce and share their music.',
        3_500,
      ],
      sent(-3),
    ),
    apply(
      ['Nina', 'Gallagher'],
      ['Hollinsea Refugee Welcome', 'charitable_incorporated_organisation', '7 Chapel Row', 0],
      [
        'Digital first steps',
        'Phones, data and first lessons for families newly settled in the town.',
        5_200,
      ],
      sent(-1),
    ),
    apply(
      JORDAN,
      DIGITAL_DEN,
      [
        'Coding club for Year 7s',
        'A weekly club for children starting secondary school, run by the young volunteers who refurbish our laptops.',
        6_000,
      ],
      { startedAt: fromSeeding(-2, '20:30'), stage: 'Intake' },
    ),
    apply(
      ['Megan', 'Thirlwell'],
      ['Kettlewick Scouts', 'registered_charity', 'Scout Hut, Moor Road', 4],
      [
        'Digital maker badges',
        'Equipment for scouts to earn digital maker and coding badges.',
        2_500,
      ],
      { startedAt: fromSeeding(-4, '18:05'), stage: 'Intake' },
    ),
    apply(
      ['Adam', 'Snaith'],
      ['Brantmoor Tenants Association', 'unincorporated_group', 'Community Flat, Moor House', 1],
      [
        'Online for every flat',
        'Help every flat in the block get online, with digital champions on each floor.',
        7_000,
      ],
      { startedAt: fromSeeding(-1, '12:40'), stage: 'Intake' },
    ),
  ],
};

export const hollinsea: Wave1Tenant = {
  slug: 'hollinsea',
  name: 'Hollinsea Community Foundation',
  theme: { brandColour: '#1d4e89', preset: 'rounded' },
  tools: ['grants', 'crm', 'assure', 'forms', 'privacy', 'insight'],
  staff: [
    ['Maeve', 'Robson', 'tenant_admin'],
    ['Callum', 'Armstrong', 'programme_manager'],
    ['Hannah', 'Bell', 'due_diligence_officer'],
    ['Sam', 'Teasdale', 'data_protection_lead'],
    ['Imogen', 'Shaw', 'analyst'],
    [...TOM, 'reviewer'],
    [...GRACE, 'reviewer'],
    [...DEV, 'reviewer'],
  ],
  programmes: [
    {
      title: 'Digital Inclusion Fund',
      summary:
        'Grants of £2,000 to £15,000 so that nobody in Hollinsea and the villages around it is shut out by not being online.',
      description:
        'We fund community groups that give people the devices, connection, skills and confidence to use the internet for work, learning, health and keeping in touch, and that bring neighbours together while they do it.',
      status: 'closed',
      rounds: [digitalInclusion],
      templates: communitySpacesFund.templates,
    },
    {
      title: 'Skills for Tomorrow Fund',
      summary:
        'Grants of £1,000 to £10,000 for science, technology, maths and enterprise learning that opens doors to good local jobs.',
      description:
        'We fund clubs, courses and placements, in and out of school, that help people of every age learn the skills the coast’s growing industries need, and that mix people who would not otherwise meet.',
      status: 'open',
      rounds: [skillsForTomorrow],
      templates: communitySpacesFund.templates,
    },
    {
      title: 'Young Makers Fund',
      summary: 'Grants of up to £3,000 for projects young people design and run themselves.',
      description:
        'A fund shaped by our youth panel, for projects led by people aged 14 to 25 that use making, coding or design to improve their neighbourhood.',
      status: 'draft',
      rounds: [
        {
          title: 'Spring 2027',
          opensAt: fromSeeding(21, '09:00'),
          closesAt: fromSeeding(63, '17:00'),
          timezone: 'Europe/London',
          budgetMinor: 30_000_00,
          awardMinMinor: 500_00,
          awardMaxMinor: 3_000_00,
          latePolicy: 'refuse',
          stages,
        },
      ],
      templates: communitySpacesFund.templates,
    },
  ],
};
