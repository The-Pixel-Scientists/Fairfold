// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The hosted demo's funder (ADR 0051): Hollinsea Community Foundation, an
// invented charity on an invented stretch of the North East coast, which
// funds social cohesion and inclusive growth through technology and
// education. Hollinsea, Brantmoor, Coldwell Staithes, Low Fellgate,
// Kettlewick and Edderby Colliery are made-up places; every group, business
// and person is invented, every address ends in .example and every postcode
// is fictional (../../synthetic.ts).
//
// Its work is in flight whenever the seed runs, since every time is counted
// from the day it runs:
//
//   Digital Inclusion Fund, Early 2026: closed seven and a half months
//     ago, four awards released and half way through (awards.ts adds their
//     payments and progress reports).
//   Digital Inclusion Fund, Autumn 2026: closed five weeks ago. Two
//     applications in Intake (one late, flagged), one withdrawn, five in
//     Assessment with reviews submitted, half done and not started, five at
//     Panel, past assessment: two decisions released (an award and a
//     decline), two recorded but not released, one waiting for the panel.
//   Skills for Tomorrow Fund, Winter 2026: open, closing in five days, ten
//     applications sent and six drafts: one of them from Jordan Heslop,
//     whose Digital Inclusion award has been released, one nearly ready to
//     send, and one from a business, stopped by the eligibility questions.
//   Young Makers Fund: a draft programme whose round opens in three weeks.
//   Coast Code Prize and Net Zero Coast Challenge: a prize and a staged
//     challenge, judged by an outside panel, each with a winner (prizes.ts).
//   Coast Fellowships: two cohorts of people paid for a year (fellowships.ts).
//   Harbour Community Pot: small projects the coast votes on (votes.ts).
//   Green Corners Fund: one round with every review in, waiting for its panel, and the next one
//     open, part way through (greening.ts).
//
// Every application answers the full form in form.ts, as a real group would:
// its organisation and board, the project and the evidence for it, who it
// is for, the programme's own questions, outcomes, a budget that adds up,
// other funders, safeguarding and risks. A draft has answered only the
// sections it has reached. answers.ts turns what is written here into them.
//
// demo-part.ts adds what grants alone does not: contact history in crm and
// monitoring visits in assure, some with follow-ups overdue.

import { formatNumber } from '@pixel-scientists/domain/platform';
import { communitySpacesFund } from '../../configured.ts';
import type { Application, Criterion, Round } from '../../scenario.ts';
import { fictionalPostcode } from '../../synthetic.ts';
import type { Wave1Tenant } from '../wave1/write.ts';
import { answersFor, upToSection, type Detail } from './answers.ts';
import { caseStaff } from './cases.ts';
import { OFFICER } from './desk.ts';
import { coastFellowships } from './fellowships.ts';
import { greenCorners, greeningAssessors } from './greening.ts';
import { harbourPot } from './votes.ts';
import { applicationForm, type Focus } from './form.ts';
import { coastCodePrize, netZeroChallenge } from './prizes.ts';

const DAY = 86_400_000;

/** A wall-clock time `days` from the day the seed runs, to the minute. */
export const fromSeeding = (days: number, time: string) =>
  `${new Date(Date.now() + days * DAY).toISOString().slice(0, 10)}T${time}`;

const criteria: readonly Criterion[] = [
  {
    label: 'Need and reach',
    guidance:
      'Does the group show who is missing out, and how the project will reach them where they are?',
    weight: 3,
    levels: [
      'Does not say who is missing out.',
      'Names a group, with nothing to show they are missing out.',
      'Shows a need, but hopes people will come to it.',
      'Shows a clear need, and goes to places people already use.',
      'Shows who is hardest to reach, and works with somebody they already trust.',
    ],
  },
  {
    label: 'Lasting skills',
    guidance:
      'Will people come away able to do something they could not before, and keep doing it?',
    weight: 2,
    levels: [
      'Nothing is taught or learnt.',
      'One-off sessions, with nothing to take away.',
      'People will learn something, but may not have a way to keep it up.',
      'People will learn a skill and have a way to practise it.',
      'People will learn a skill, use it, and go on to teach somebody else.',
    ],
  },
  {
    label: 'Bringing people together',
    guidance:
      'Does the project mix people who would not otherwise meet: ages, backgrounds, neighbourhoods?',
    weight: 2,
    levels: [
      'Only for people who know each other already.',
      'Open to all, with no plan to bring anybody new in.',
      'Some mixing is likely, but not planned.',
      'Planned so that different groups meet, more than once.',
      'Run by people from different groups, who will go on meeting afterwards.',
    ],
  },
];

/** Asked at Assessment beside the scores, answered in words (issue 92). */
const questions = [
  {
    label: 'What will change for the people this reaches?',
    guidance: 'In a few sentences, in your own words.',
    required: true,
  },
  {
    label: 'Is there anything the panel should know?',
    guidance: 'Concerns, links to other work, or questions to ask the applicant.',
  },
];

const stages = [{ name: 'Intake' }, { name: 'Assessment', criteria, questions }, { name: 'Panel' }];

/** Answers to the first question, given in turn to each review at Assessment. */
const changes = [
  'Older people in the town get a regular, friendly place to learn the basics, with the same volunteers each week.',
  'Young carers get time away from caring and a mentor they choose. The plan for keeping in touch is clear.',
  'Families on the estate gain a safe space after school. The numbers are modest but believable.',
  'People leaving hospital get help settling back at home, which the local trust says it cannot offer itself.',
  'The group reaches people other services miss, and its plan for the first three months is realistic.',
];
let answered = 0;
const answer = (): string => changes[answered++ % changes.length] ?? '';

const TOM = ['Tom', 'Charlton'] as const;
const GRACE = ['Grace', 'Milburn'] as const;
const DEV = ['Dev', 'Ramsay'] as const;

type Score = readonly [score: number, comment: string];

/** A review submitted at Assessment, for an application that has since moved on to Panel. */
const assessed = (
  reviewer: readonly [string, string],
  need: Score,
  skills: Score,
  together: Score,
) => ({
  reviewer,
  scores: [need, skills, together],
  submitted: true,
  stage: 'Assessment',
  answers: [answer()],
});

const towns = [
  'Hollinsea',
  'Brantmoor',
  'Coldwell Staithes',
  'Low Fellgate',
  'Kettlewick',
  'Edderby Colliery',
];

let postcode = 7_000;

/** A group outside the UK: its own town, postcode and country, all invented. */
interface Abroad {
  readonly town: string;
  readonly postcode: string;
  readonly countryCode: string;
}

type Extra = Partial<Omit<Application, 'answers'>> &
  Pick<Application, 'startedAt' | 'stage'> & {
    /** For a draft: how many of the form's sections it has answered. */
    readonly sections?: number;
  };

/** A round's applications, each answering `form`. */
function applyTo(form: unknown) {
  /** An application: who, for which group, what, its full answers, and where it has got to. */
  return function apply(
    applicant: readonly [string, string],
    group: readonly [name: string, legalForm: string, street: string, town: number | Abroad],
    project: readonly [title: string, summary: string],
    detail: Detail,
    extra: Extra,
  ): Application {
    const [name, legalForm, street, town] = group;
    const [title, summary] = project;
    const { sections, ...rest } = extra;
    postcode += 37;
    const organisation =
      typeof town === 'number'
        ? {
            name,
            legalForm,
            addressLine1: street,
            town: towns[town] ?? 'Hollinsea',
            postcode: fictionalPostcode(postcode),
          }
        : { name, legalForm, addressLine1: street, ...town };
    // As applicantEmailOf() makes it for the hollinsea tenant.
    const email = `${applicant[0]}.${applicant[1]}@applicants.hollinsea.example`.toLowerCase();
    const answers = answersFor({ applicant, email, organisation, title, summary }, detail);
    return {
      applicant,
      organisation,
      answers: sections === undefined ? answers : upToSection(form, answers, sections),
      ...rest,
    };
  };
}

/** When people start and send applications: evenings and lunch breaks, mostly, and one small hour. */
const times = [
  ['19:10', '21:45'],
  ['10:05', '12:40'],
  ['20:30', '23:12'],
  ['07:50', '13:05'],
  ['14:20', '16:58'],
  ['18:45', '22:30'],
  ['09:15', '11:27'],
  ['21:40', '00:35'],
  ['12:10', '17:20'],
] as const;

let sending = 0;

/** Sent `days` from seeding, started a week before. */
function sent(days: number, stage = 'Intake') {
  const [started, submitted] = times[sending % times.length] ?? ['19:10', '21:45'];
  sending += 1;
  return {
    startedAt: fromSeeding(days - 7, started),
    submittedAt: fromSeeding(days, submitted),
    stage,
  };
}

const roundForm = (focus: Focus, minMinor: number, maxMinor: number) =>
  applicationForm(focus, {
    minMinor,
    maxMinor,
    hint: `Between £${formatNumber(minMinor / 100)} and £${formatNumber(maxMinor / 100)}.`,
  });

const JORDAN = ['Jordan', 'Heslop'] as const;
const DIGITAL_DEN = [
  'Brantmoor Digital Den',
  'charitable_incorporated_organisation',
  '3 Pit Row',
  1,
] as const;

/** What the Den says about itself in every application. */
const theDen = {
  role: 'Coordinator',
  founded: 2020,
  staff: 2,
  volunteers: 18,
  income: 54_000,
  reserves: 8_000,
  purpose:
    'We collect, wipe and refurbish donated computers and get them to people who need them, and we teach basic digital skills from our shopfront on Pit Row. Most of our refurbishing is done by young volunteers, alongside retired IT workers.',
  policies: [
    'safeguarding',
    'equality',
    'dataprotection',
    'healthsafety',
    'volunteering',
    'complaints',
    'environment',
  ],
  heard: 'funder',
} as const;

const DI_FORM = roundForm('online', 2_000_00, 15_000_00);
const di = applyTo(DI_FORM);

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
  form: DI_FORM,
  reviewers: [TOM, GRACE, DEV],
  applications: [
    di(
      ['Shona', 'Craggs'],
      ['Kettlewick Library Friends', 'unincorporated_group', 'The Old Reading Room', 4],
      [
        'Tablets and tea',
        'Weekly drop-ins where older residents learn to video call family, book appointments and spot scams, with volunteers from the sixth form.',
      ],
      {
        role: 'Secretary',
        founded: 2011,
        staff: 0,
        volunteers: 14,
        income: 6_300,
        reserves: 2_100,
        website: false,
        purpose:
          'We are the friends group that has kept Kettlewick’s library open three days a week since the council cut its hours. We also run reading groups, a children’s story time and a local history archive.',
        policies: ['safeguarding', 'dataprotection', 'volunteering'],
        contactBy: 'phone',
        access: 'Phone calls are easier for me than email, in the daytime.',
        sofar:
          'A volunteer ran an informal tablet session last winter. Eleven people came every week for six weeks and three of them now video call grandchildren abroad, but we had only two tablets and no proper plan.',
        need: 'Kettlewick has the oldest population of the six villages, and in the last two years the bank, the post office counter and the surgery’s walk-in appointments have all moved online. Members tell us they rely on neighbours or family to book a doctor or check a pension, and several have lost money to scam texts. The parish council’s survey found almost one in three people over 65 in the village had not used the internet in the last three months. Nothing else is on offer here: the nearest course is in Hollinsea, and the bus runs every two hours.',
        activities:
          'A two-hour drop-in every Tuesday and Thursday afternoon in the library’s reading room, for 40 weeks. Each session has tea, a short talk on one topic (video calls, the NHS app, online banking, spotting scams), then one-to-one help. Sixth formers from Kettlewick Academy volunteer as digital buddies as part of their enrichment hours, supervised by two trained library volunteers. People can borrow one of eight tablets for a fortnight between sessions.',
        towns: ['kettlewick'],
        starts: 20,
        months: 10,
        partners: [
          ['Kettlewick Academy', 'Sixth form digital buddies, two at each session', true],
          ['Kettlewick Surgery patient group', 'Refers people, and helps with the NHS app', true],
          ['Hollinsea Citizens Advice', 'A scams awareness talk each term', false],
        ],
        people: 60,
        groups: ['older', 'disabled', 'carers'],
        reach:
          'Story time and the history group already bring older people in, and the surgery will hand out our leaflet with repeat prescriptions. We will knock on doors in the sheltered housing on Moor Road with the warden. Sessions are free, in a ground floor room next to the bus stop, and nobody needs to book.',
        together:
          'The buddies are 16 and 17, and most have never had a proper conversation with someone in their eighties. Last winter showed that both sides get a lot from it: the young people learned patience, and older members came to see the sixth form’s art exhibition.',
        voice:
          'We asked the people who came last winter what they wanted to learn. Video calls and the NHS app topped the list, and they asked for afternoons, not mornings, and for tea. Two of them now sit on our planning group.',
        focus: {
          barriers: ['device', 'skills', 'confidence', 'safety'],
          devices: [8, 'borrow', true],
          framework: true,
          aftercare:
            'The library keeps two public computers, and our volunteers will run a monthly drop-in after the grant ends. Everyone gets a printed guide and the number of the borough’s digital helpline.',
        },
        outcomes: [
          [
            'Older residents video call family on their own',
            'Buddies tick off each skill on a record card',
            45,
          ],
          [
            'People book GP appointments and repeat prescriptions online',
            'We ask at the start and three months later',
            35,
          ],
          [
            'People are confident spotting a scam',
            'A short quiz at the first and last session',
            50,
          ],
        ],
        lasting:
          'The tablets stay with the library to lend, and the buddy scheme becomes part of the Academy’s enrichment programme. Our volunteers will have run 80 sessions and can keep a monthly drop-in going.',
        learning:
          'We will write a short guide to running a buddy scheme with a school, and share it through the county’s library friends network.',
        budget: [
          ['Eight tablets with cases and keyboards', 'equipment', 1_960],
          ['Mobile data for the loan tablets, 12 months', 'connectivity', 480],
          ['Digital champion training for two volunteers', 'training', 360],
          ['Tea, milk and biscuits, 80 sessions', 'food', 640],
          ['Printed guides and leaflets', 'publicity', 260],
          ['Volunteer travel expenses', 'volunteers', 300],
          ['Insurance for loaned equipment', 'overheads', 200],
        ],
        others: [['Kettlewick Parish Council', 500, 'confirmed']],
        inKind: 'The council lets us use the reading room free, worth about £1,600 a year.',
        safeguarding:
          'Our chair is our safeguarding lead and did the county’s adult safeguarding course last year. Buddies always work in the open room with a library volunteer present, never alone with anyone or in anyone’s home, and never handle passwords or bank cards. Any concern goes to the lead the same day.',
        risks: [
          ['Not enough buddies in exam season', 'medium', 'Library volunteers cover May and June'],
          ['Loaned tablets not returned', 'low', 'A simple loan agreement and a reminder call'],
        ],
        heard: 'newsletter',
      },
      sent(-40),
    ),
    di(
      ['Kyle', 'Bainbridge'],
      ['Edderby Colliery Welfare Hall', 'registered_charity', 'Welfare Road', 5],
      [
        'Hall wifi and a laptop library',
        'Fast wifi for the hall and twenty laptops people can borrow for job searches, college work and benefit claims.',
      ],
      {
        role: 'Hall manager',
        founded: 1924,
        staff: 2,
        volunteers: 25,
        income: 48_000,
        reserves: 9_000,
        purpose:
          'The Welfare Hall was built by the miners in 1924 and is now run by local trustees as the village’s only community building. It hosts a food pantry, a toddler group, the brass band, bingo, a job club and family parties.',
        policies: [
          'safeguarding',
          'equality',
          'dataprotection',
          'healthsafety',
          'volunteering',
          'complaints',
        ],
        contactBy: 'either',
        need: 'Since the pit closed, Edderby Colliery has had some of the highest unemployment on the coast. The job club meets in the hall every Wednesday, but our wifi only reaches the office, so people cannot search or apply for jobs during it. Universal Credit, college applications and job sites all need a device, and the job club volunteers say half the people who come rely on a phone with a cracked screen and no data. The library closed in 2019, and the nearest public computers are four miles away.',
        activities:
          'Install business broadband and wifi across the main hall, small hall and kitchen. Set up a library of 20 laptops that people can use in the hall whenever it is open, or borrow for a week for job applications, college work or claims. Job club volunteers will give every borrower an induction, and run an extra Saturday job club once a month.',
        towns: ['edderby'],
        starts: 14,
        months: 12,
        partners: [
          ['Edderby Colliery Job Club', 'Runs inductions and supports borrowers', true],
          ['Hollinsea College', 'Taster sessions for online courses, in the hall', true],
          ['Coast Works Employment Service', 'Advisers’ drop-in appointments in the hall', false],
        ],
        people: 150,
        groups: ['adults', 'outofwork', 'lowincome', 'youngadults'],
        reach:
          'Everyone who uses the pantry, the toddler group or bingo will hear about it, and the job club and the visiting work coach will refer people. Laptops are lent with no deposit, only proof of address, so nobody is put off.',
        together:
          'The hall is the one place where every generation in the village still meets. Wifi in the main hall means toddler group parents, the band’s young players and the job club regulars share the same space and kit, and we will run family tech afternoons in the school holidays.',
        voice:
          'In our annual survey 62 of 90 hall users put wifi first. The job club members chose laptops over tablets because they need keyboards for CVs and applications.',
        focus: {
          barriers: ['device', 'connection', 'skills', 'cost'],
          devices: [20, 'borrow', true],
          framework: false,
          aftercare:
            'The hall office is open five days a week and the manager can help with problems. The job club carries on every Wednesday.',
        },
        outcomes: [
          [
            'People apply for jobs and courses they could not before',
            'The job club’s log of applications made on hall laptops',
            80,
          ],
          [
            'People manage their Universal Credit claims themselves',
            'A short survey when laptops come back',
            60,
          ],
          ['More people use the hall', 'Footfall count, against last year', 150],
        ],
        lasting:
          'From the second year the broadband will be paid from room hire, which we expect to rise once there is wifi. With care the laptops will last at least four years.',
        budget: [
          ['Business broadband: installation and first year', 'connectivity', 1_400],
          ['Wifi access points and cabling for three rooms', 'equipment', 1_850],
          ['Twenty refurbished laptops', 'equipment', 5_000],
          ['Lockable charging trolley', 'equipment', 850],
          ['Device management software, one year', 'software', 300],
          ['Saturday job club volunteer expenses', 'volunteers', 400],
        ],
        inKind: 'An electrician on our committee will run the cabling at cost.',
        risks: [
          ['Laptops lost or damaged', 'medium', 'Loan agreement, cases, and a repair fund'],
          ['Broadband installation delayed', 'low', 'A mobile hotspot until it is in'],
        ],
        heard: 'funder',
      },
      // Sent a day after the round closed: accepted and flagged.
      sent(-34),
    ),
    di(
      ['Amira', 'Saleh'],
      ['Hollinsea Women Online', 'community_interest_company', '12 Quay Street', 0],
      [
        'Confident online',
        'Digital skills in Arabic, Kurdish and English for women new to the town, run with the college and the mosque.',
      ],
      {
        role: 'Director',
        founded: 2023,
        staff: 1,
        volunteers: 9,
        income: 18_500,
        purpose:
          'We support women who have recently moved to Hollinsea to build confidence, skills and friendships. We run a weekly women’s group and English conversation, and help with schools, health and housing.',
        policies: ['safeguarding', 'equality', 'dataprotection', 'volunteering'],
        need: 'The women in our group say the internet is how everything works here, from school apps to booking a GP, but most courses are in English and mixed, which many do not feel able to attend. Of the 46 women who came to our group last year, 31 said they need a husband or child to do things online for them.',
        activities:
          'A ten-week course, run three times, in women-only sessions at our Quay Street centre with a crèche. Bilingual tutors from the college teach in Arabic, Sorani Kurdish and English: using a smartphone safely, school apps, the NHS app, online banking and Universal Credit, and staying safe online.',
        towns: ['hollinsea'],
        starts: 21,
        months: 9,
        partners: [
          ['Hollinsea College', 'Bilingual tutors and accreditation', true],
          ['Hollinsea Mosque', 'A room for two of the courses, and help reaching women', true],
        ],
        people: 45,
        groups: ['newarrivals', 'english', 'families', 'adults'],
        reach:
          'Through our weekly group, the mosque, and two primary schools with many new families. The crèche and bus fares are paid, so cost is no barrier.',
        together:
          'Each course ends with a shared lunch with the Hollinsea women’s institute digital group, so the women meet longer-standing residents who are learning too.',
        voice:
          'Women in our group chose the topics, and asked for women-only sessions with a crèche.',
        focus: {
          barriers: ['skills', 'confidence', 'language', 'safety'],
          framework: true,
          aftercare: 'Our weekly women’s group carries on, with a volunteer digital helper.',
        },
        outcomes: [
          [
            'Women use school and health apps for themselves',
            'Tutor checklist at the end of each course',
            40,
          ],
          ['Women feel safer online', 'A confidence scale before and after', 40],
        ],
        lasting:
          'Six women from the first course will train as volunteer helpers for our weekly group.',
        budget: [
          ['Bilingual tutors, 30 sessions', 'sessional', 3_600],
          ['Crèche workers, 30 sessions', 'sessional', 1_800],
          ['Bus fares for learners', 'travel', 500],
          ['Shared lunches', 'food', 300],
          ['Translated handouts', 'publicity', 300],
        ],
        safeguarding:
          'Our director is the safeguarding lead. Crèche workers are qualified and DBS checked, and the crèche is in the next room. Tutors follow the college’s safeguarding procedure.',
        risks: [['Women cannot come because of childcare', 'low', 'A crèche at every session']],
        heard: 'word',
      },
      { ...sent(-50), withdrawnAt: fromSeeding(-45, '10:20') },
    ),
    di(
      ['Liam', 'Dodds'],
      ['Low Fellgate Youth Project', 'registered_charity', 'Fellgate Community Centre', 3],
      [
        'Code club after school',
        'Two evenings a week of coding and robotics for 11 to 16 year olds, with a hot meal and a bus home.',
      ],
      {
        role: 'Project lead',
        founded: 2004,
        staff: 4,
        volunteers: 12,
        income: 86_000,
        reserves: 21_000,
        purpose:
          'We run youth clubs, detached youth work and holiday programmes for young people aged 11 to 19 on the Fellgate estate.',
        policies: [
          'safeguarding',
          'equality',
          'dataprotection',
          'healthsafety',
          'volunteering',
          'complaints',
        ],
        contactBy: 'phone',
        sofar:
          'We ran a six-week coding taster in the summer holidays with a volunteer from a local software firm. Eighteen young people came, twelve of them every week, and they asked for it to keep going.',
        need: 'Low Fellgate is among the most deprived tenth of neighbourhoods in England. Apart from our Friday club there is nothing on the estate in the evenings, and the Academy tells us only a handful of pupils from the estate take computing at GCSE. In our youth survey last spring, 64 of 110 young people said they would come to a tech club on the estate, and 40 said they often go without an evening meal.',
        activities:
          'Two evenings a week in term time at Fellgate Community Centre, for 38 weeks: coding in Scratch and Python, building robots and simple games, with a hot meal each night and a minibus home for those on the far side of the estate. Each term ends with a showcase for families. After two terms, older members can train as young leaders.',
        towns: ['lowfellgate'],
        starts: 10,
        months: 10,
        partners: [
          ['Fellgate Academy', 'Referrals, and a computing teacher who volunteers monthly', true],
          ['Hollinsea College', 'Taster days on digital courses', true],
          ['Tidewater Software', 'Volunteer mentors', true],
        ],
        people: 40,
        groups: ['young', 'lowincome', 'families'],
        reach:
          'Our detached youth workers know the young people who hang around the shops in the evening, and will invite them in person. The meal and the bus home make it easy to say yes.',
        together:
          'The main road splits the estate, and young people from the two sides rarely mix. The centre sits between them, and we mix the teams on purpose.',
        voice:
          'The summer group chose the club’s name, its projects and the menu. Two of them sit on our youth board, which will review the club each term.',
        focus: {
          barriers: ['skills', 'device', 'confidence'],
          devices: [15, 'borrow', true],
          framework: false,
          aftercare:
            'Young people keep their accounts and projects, and can use the laptops at our open Friday club.',
        },
        outcomes: [
          ['Young people write simple programs', 'Projects shown at each showcase', 30],
          ['More young people choose computing options', 'Options data from the Academy', 10],
          ['Young people eat a proper meal twice a week', 'Attendance and meal register', 40],
        ],
        lasting:
          'The laptops and robot kits stay with the project. Young leaders trained in the first year will help run the club, and the Academy will fund one evening from its own budget if numbers hold.',
        learning: 'We will present the club at the borough youth work forum.',
        budget: [
          ['Youth worker, two evenings a week for 38 weeks', 'staff', 4_560],
          ['Fifteen laptops', 'equipment', 3_300],
          ['Robot and electronics kits', 'equipment', 900],
          ['Hot meals, 76 evenings', 'food', 1_520],
          ['Minibus fuel and driver', 'travel', 720],
        ],
        others: [
          ['Fellgate Housing Association community fund', 2_000, 'confirmed'],
          ['Northern Coast Community Trust', 3_000, 'applied'],
        ],
        safeguarding:
          'Our senior youth worker is the safeguarding lead, with the manager as deputy. All staff and volunteers have enhanced DBS checks and yearly safeguarding training. There are always two adults present, including on the minibus, and parents give consent and contact details.',
        risks: [
          [
            'Young people stop coming once the novelty wears off',
            'medium',
            'Young people choose each term’s projects',
          ],
          ['Volunteer mentors drop out', 'medium', 'Mentors from three firms, not one'],
          ['Laptops damaged', 'low', 'Cases and a lockable cupboard'],
        ],
        heard: 'event',
      },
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
            answers: [
              'Teenagers on the estate get somewhere to go on weekday evenings, and a route into college.',
              'The school is keen, but ask who runs it in the holidays.',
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
    di(
      ['Ellen', 'Forster'],
      ['Coldwell Staithes Men in Sheds', 'unincorporated_group', 'The Boathouse', 2],
      [
        '3D printing in the shed',
        'A 3D printer and a laser cutter, with sessions where retired fitters teach design to young people from the training centre.',
      ],
      {
        role: 'Treasurer',
        founded: 2017,
        staff: 0,
        volunteers: 22,
        income: 9_400,
        reserves: 3_500,
        website: false,
        purpose:
          'A shed in the old lifeboat boathouse where about 40 people, mostly retired men, meet to make and mend things, share skills and look out for each other.',
        policies: ['safeguarding', 'healthsafety', 'volunteering', 'dataprotection'],
        sofar:
          'Once a month we already run woodworking with apprentices from the training centre. It works: two of the apprentices now come every week.',
        need: 'Many members worked in the shipyard and the fitting shops, and have skills that are being lost, but have never designed anything on a computer. Loneliness is the main reason people join: half our members live alone. The training centre says its engineering apprentices get little hands-on time with prototyping kit.',
        activities:
          'Buy a 3D printer, a small laser cutter and two design laptops. Run a weekly Wednesday session where members and apprentices learn computer-aided design together, and a monthly open day for the village. Projects include repairs for local people, aids for disabled residents, and parts for the lifeboat station.',
        towns: ['coldwell'],
        starts: 21,
        months: 12,
        partners: [
          ['Coldwell Staithes Training Centre', 'Sends six apprentices a term', true],
          ['Coldwell Staithes lifeboat crew', 'Commissions small parts', false],
        ],
        people: 50,
        groups: ['older', 'youngadults', 'disabled'],
        reach:
          'The surgery’s social prescriber refers men who are isolated, and our open days are advertised in the harbour shop and the parish magazine.',
        together:
          'Retired fitters in their seventies and apprentices aged 17 to 20 working at the same bench, each teaching the other.',
        voice:
          'Members voted for the printer and cutter at our annual meeting, and the apprentices chose the design software.',
        focus: {
          barriers: ['skills', 'confidence', 'access'],
          framework: false,
          aftercare: 'The shed is open three days a week, and members who learn first help others.',
        },
        outcomes: [
          ['Older members design and make on a computer', 'Projects logged in the shed book', 25],
          [
            'Apprentices gain prototyping experience',
            'Recorded in their training centre logbooks',
            18,
          ],
          ['Members feel less alone', 'A short wellbeing scale every six months', 40],
        ],
        lasting:
          'The equipment stays in the shed, kept up from members’ subscriptions, and repairs for the village bring in a small income.',
        budget: [
          ['3D printer and filament', 'equipment', 1_900],
          ['Desktop laser cutter with fume extraction', 'equipment', 3_600],
          ['Two design laptops', 'equipment', 1_300],
          ['Design software licences', 'software', 200],
          ['Electrical and fire safety work', 'other', 400],
        ],
        safeguarding:
          'Our secretary is the safeguarding lead. Apprentices under 18 are always in a group with two DBS-checked members, and the training centre’s own procedure applies.',
        risks: [
          ['Injury on the laser cutter', 'medium', 'An induction for every user, enclosed machine'],
          ['Fumes in the workshop', 'low', 'Extraction unit and window vent'],
        ],
        heard: 'website',
      },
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
            answers: [answer()],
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
    di(
      ['Priya', 'Nair'],
      ['Brantmoor Parents Forum', 'unincorporated_group', 'Brantmoor Primary School', 1],
      [
        'Family maths nights',
        'Parents and children learn maths together through games, with crèche places and interpreters.',
      ],
      {
        role: 'Chair',
        founded: 2019,
        staff: 0,
        volunteers: 11,
        income: 3_200,
        website: false,
        purpose:
          'A group of parents at Brantmoor Primary School who run family events, a uniform swap and a breakfast club rota, and speak up for families in the area.',
        policies: ['safeguarding', 'equality', 'dataprotection'],
        need: 'Teachers say many parents want to help with maths homework but feel they cannot, because they struggled at school or were taught differently, and a quarter of families speak a language other than English at home. In the school’s survey, 58% of parents said they were not confident helping with maths. Brantmoor’s maths results at the end of primary school are below the local average.',
        activities:
          'Six evening sessions a term at the school, for 12 families at a time: maths games, puzzles, and a free maths app for families to use at home, with a meal, crèche places and interpreters in Polish, Urdu and Romanian.',
        towns: ['brantmoor'],
        starts: 30,
        months: 9,
        partners: [
          ['Brantmoor Primary School', 'The room, a teacher at each session, the app', true],
        ],
        people: 70,
        groups: ['families', 'children', 'english', 'lowincome'],
        reach:
          'Class teachers will invite families they know would benefit. Sessions come with food and childcare, and are after work.',
        together:
          'Families from the school’s different language communities rarely mix, and maths games need no shared language.',
        voice: 'Parents voted for evening sessions and food, and asked for interpreters.',
        focus: {
          barriers: ['skills', 'confidence', 'language'],
          framework: false,
          aftercare: 'The school’s family support worker will help families with the app.',
        },
        outcomes: [
          ['Parents feel confident helping with maths homework', 'A survey before and after', 50],
          ['Families use the maths app at home', 'The app’s usage reports', 40],
        ],
        lasting: 'Parent volunteers will be trained to run the sessions themselves.',
        budget: [
          ['Interpreters, 18 sessions', 'sessional', 1_260],
          ['Crèche workers, 18 sessions', 'sessional', 900],
          ['Family meals, 18 sessions', 'food', 990],
          ['Maths games and resources', 'equipment', 450],
        ],
        safeguarding:
          'The school’s designated safeguarding lead oversees the sessions, and the crèche workers are school staff with enhanced checks.',
        heard: 'council',
      },
      { ...sent(-41, 'Assessment'), reviews: [{ reviewer: GRACE, scores: [] }] },
    ),
    di(
      ['Gary', 'Lumsden'],
      ['Kettlewick Credit Union', 'community_benefit_society', '8 Market Place', 4],
      [
        'Money skills online',
        'Short online courses on budgeting apps and safe banking, with one-to-one help in the branch.',
      ],
      {
        role: 'Development officer',
        founded: 1998,
        staff: 3,
        volunteers: 15,
        income: 112_000,
        reserves: 40_000,
        purpose:
          'A not-for-profit savings and loans co-operative owned by its 2,100 members, offering fair loans and savings to people the banks turn away.',
        policies: ['equality', 'dataprotection', 'healthsafety', 'volunteering', 'complaints'],
        need: 'Members increasingly need our app and online banking, yet a third of members over 55 still visit the branch for every transaction. When the high street bank closed last year many lost easy access to cash. Members tell us they are afraid of making a mistake, or being scammed, online.',
        activities:
          'Six short courses (budgeting apps, safe banking, spotting scams, using our app, comparing bills, credit scores), run in the branch on Monday mornings and repeated online on Thursday evenings, with one-to-one appointments.',
        towns: ['kettlewick', 'online'],
        starts: 14,
        months: 12,
        partners: [
          ['Hollinsea Citizens Advice', 'Debt advice referrals, and a scams session', true],
        ],
        people: 120,
        groups: ['older', 'lowincome', 'adults'],
        reach:
          'Everyone who visits the branch will be offered a place; our staff know who struggles.',
        together:
          'Mixed sessions of members in their twenties and seventies, who teach each other.',
        voice: 'Our members’ forum chose the six topics.',
        focus: {
          barriers: ['skills', 'confidence', 'safety'],
          framework: true,
          aftercare: 'Branch staff help members every day.',
        },
        outcomes: [
          ['Members use online banking safely', 'App sign-ups among course members', 70],
          ['Members save regularly', 'New regular savers', 40],
        ],
        lasting: 'The courses become part of our member education programme.',
        budget: [
          ['Trainer, 72 sessions', 'sessional', 3_240],
          ['Two branch tablets for learners', 'equipment', 560],
          ['Course guides', 'publicity', 600],
          ['Video call platform, one year', 'software', 600],
        ],
        others: [['Kettlewick Credit Union education fund', 1_000, 'confirmed']],
        heard: 'website',
      },
      {
        ...sent(-39, 'Assessment'),
        reviews: [{ reviewer: DEV, scores: [[4, 'Strong local partnerships.']] }],
      },
    ),
    di(
      ['Rosie', 'Tait'],
      ['Hollinsea Deaf Club', 'registered_charity', '41 Sea View Terrace', 0],
      [
        'Captioned and connected',
        'Training in captioning and video relay tools, so members can use online services without a go-between.',
      ],
      {
        role: 'Club secretary',
        founded: 1952,
        staff: 0,
        volunteers: 10,
        income: 7_800,
        purpose:
          'A social club for Deaf and hard of hearing people across the coast. We meet twice a week, run BSL classes for hearing people and organise a yearly trip.',
        policies: ['safeguarding', 'equality', 'dataprotection'],
        access: 'I am Deaf. Please email, or book a BSL interpreter for any call or meeting.',
        need: 'Many members use BSL as their first language and find written English hard. Online services, from GP booking to banks, assume people can phone or read complicated English. Video relay and captioning tools help, but most members have never been shown them, and some have been turned away by services that did not know about them.',
        activities:
          'Twenty workshops in BSL, led by a Deaf tutor, on video relay services, captioning apps, video calls and the NHS app. Members practise on club tablets, then at home.',
        towns: ['hollinsea'],
        starts: 21,
        months: 8,
        people: 35,
        groups: ['disabled', 'older', 'adults'],
        reach: 'Through the club and the regional Deaf network’s BSL video newsletter.',
        together:
          'Hearing learners from our evening BSL class will volunteer as practice partners.',
        voice: 'Members asked for the workshops at our annual meeting, and chose the tutor.',
        focus: {
          barriers: ['access', 'skills', 'confidence', 'device'],
          devices: [6, 'borrow', true],
          framework: false,
          aftercare: 'Our twice-weekly club nights.',
        },
        outcomes: [
          ['Members use video relay to contact services', 'Workshop records', 25],
          ['Members book GP appointments online', 'A member survey in BSL', 20],
        ],
        lasting: 'Members trained as peer helpers will keep helping others.',
        budget: [
          ['Deaf BSL tutor, 20 workshops', 'sessional', 2_400],
          ['Six tablets', 'equipment', 1_500],
          ['Mobile data, one year', 'connectivity', 360],
          ['Room hire', 'venue', 540],
        ],
        safeguarding:
          'Our secretary is the safeguarding lead, trained in adult safeguarding. The tutor is DBS checked.',
        heard: 'event',
      },
      sent(-37, 'Assessment'),
    ),
    di(
      JORDAN,
      DIGITAL_DEN,
      [
        'Refurbished laptops for families',
        'Collect, wipe and refurbish donated laptops, then lend them with a first lesson to families without a computer at home.',
      ],
      {
        ...theDen,
        sofar:
          'Since 2020 we have refurbished over 600 devices, mostly for older people and job seekers referred by the council. We have learned that a device on its own is not enough: people need a first lesson and somewhere to ask for help.',
        need: 'Brantmoor’s two primary schools tell us around one in five families has no computer at home, only phones. Homework, school apps and parents’ job searches all suffer. Our waiting list for family laptops is 70 long.',
        activities:
          'Collect laptops from local firms and the council, wipe them to a recognised standard and refurbish them. Lend each family a laptop for the school year, with a first lesson at the Den, and run a Saturday help morning.',
        towns: ['brantmoor', 'lowfellgate'],
        starts: -20,
        months: 12,
        partners: [
          ['Brantmoor Primary School', 'Identifies families and hosts lessons', true],
          ['Moorside Primary School', 'Identifies families', true],
          ['Hollinsea Borough Council IT team', 'Donates retired laptops', true],
        ],
        people: 120,
        groups: ['families', 'children', 'lowincome'],
        reach: 'The schools pick families discreetly, and we deliver to the door where needed.',
        together:
          'Young volunteers, many of them from families who borrowed before, refurbish the laptops alongside retired IT workers.',
        voice: 'Parents on our waiting list told us they wanted a year’s loan and a first lesson.',
        focus: {
          barriers: ['device', 'skills', 'connection', 'cost'],
          devices: [70, 'borrow', true],
          framework: true,
          aftercare:
            'Saturday help mornings at the Den carry on, paid for by our refurbished laptop sales.',
        },
        outcomes: [
          ['Families have a working laptop at home', 'Our loan register', 70],
          ['Children complete homework online', 'Feedback from the schools each term', 90],
          [
            'Parents use the laptop for job searches or courses',
            'A survey when laptops come back',
            40,
          ],
        ],
        lasting: 'The laptops come back each summer and go to another family the next year.',
        budget: [
          ['Refurbishment technician, part time', 'staff', 4_200],
          ['Replacement batteries, chargers and drives', 'equipment', 2_100],
          ['Data erasure software licences', 'software', 400],
          ['Mobile data dongles for families without broadband', 'connectivity', 1_200],
          ['Delivery van fuel', 'travel', 600],
        ],
        others: [['Hollinsea Borough Council household support fund', 1_500, 'confirmed']],
        inKind: 'Donated laptops worth around £15,000.',
        safeguarding:
          'Our coordinator is the safeguarding lead. Volunteers under 18 always work with two DBS-checked adults, and home deliveries are made in pairs.',
        risks: [
          ['Not enough donated laptops', 'medium', 'Agreements with three firms and the council'],
          ['Data left on donated devices', 'low', 'Certified erasure and a wiping log'],
        ],
      },
      {
        ...sent(-60, 'Panel'),
        reviews: [
          assessed(
            TOM,
            [5, 'A waiting list of 70 families and both schools behind it.'],
            [4, 'The first lesson and Saturday help make the laptops useful, not just owned.'],
            [4, 'Former borrowers now refurbish laptops for the next families.'],
          ),
          assessed(
            DEV,
            [5, 'Clear, local and evidenced.'],
            [4, 'Track record of 600 devices; the wiping log is a good sign.'],
            [3, 'Mixing is a by-product rather than a design aim.'],
          ),
        ],
        decision: { outcome: 'accepted', amountMinor: 8_500_00, released: true },
      },
    ),
    di(
      ['Mark', 'Hedley'],
      ['Coldwell Staithes Gaming Collective', 'community_interest_company', '2 Harbour Lane', 2],
      [
        'Esports league',
        'A local esports league with coaching for young people, using the collective’s own gaming room.',
      ],
      {
        role: 'Founder',
        founded: 2024,
        staff: 1,
        volunteers: 4,
        income: 12_000,
        purpose:
          'A gaming room above the harbour arcade where young people play, stream and learn about games.',
        policies: ['safeguarding', 'dataprotection'],
        need: 'Young people in Coldwell Staithes have little to do in the evenings, and gaming is what many of them already do alone at home.',
        activities: 'A weekly esports league with coaching, streaming kit and a summer tournament.',
        towns: ['coldwell', 'online'],
        starts: 30,
        months: 12,
        people: 60,
        groups: ['young', 'youngadults'],
        reach: 'Social media, and posters in the arcade.',
        together: 'Teams from different villages play each other.',
        voice: 'Our regular players asked for a league.',
        focus: {
          barriers: ['device', 'connection'],
          framework: false,
          aftercare: 'The gaming room stays open.',
        },
        outcomes: [['Young people take part in a league', 'Sign-ups', 60]],
        lasting: 'Entry fees could pay for future seasons.',
        budget: [
          ['Eight gaming PCs', 'equipment', 9_600],
          ['Streaming kit', 'equipment', 1_800],
          ['Coach', 'sessional', 2_000],
          ['Tournament prizes', 'other', 600],
        ],
        safeguarding: 'Our founder is DBS checked.',
        heard: 'social',
      },
      {
        ...sent(-48, 'Panel'),
        reviews: [
          assessed(
            GRACE,
            [2, 'Need is asserted, not shown: no survey, no referral routes.'],
            [2, 'Unclear what anyone learns beyond playing.'],
            [3, 'Inter-village teams are a nice idea.'],
          ),
          assessed(
            DEV,
            [2, 'Two thirds of the budget is gaming PCs for the company’s own room.'],
            [2, 'No progression or qualification.'],
            [2, 'Reach depends on social media alone.'],
          ),
        ],
        decision: { outcome: 'declined', released: true },
      },
    ),
    di(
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
      ],
      {
        role: 'Partnership manager',
        founded: 2015,
        staff: 3,
        volunteers: 8,
        income: 95_000,
        reserves: 25_000,
        purpose:
          'A partnership of the primary school, the Welfare Hall and Hollinsea College that brings adult learning back to the village.',
        policies: [
          'safeguarding',
          'equality',
          'dataprotection',
          'healthsafety',
          'volunteering',
          'complaints',
          'environment',
        ],
        sofar:
          'Fourteen people started our first maths course in 2025: nine passed an entry level maths qualification and four went on to college courses.',
        need: 'One in four adults in Edderby Colliery has no qualifications, nearly twice the regional figure, and many left school when the pit closed. Employers on the new business park ask for maths and digital skills at level 1.',
        activities:
          'Two 20-week courses in maths and essential digital skills at the Welfare Hall, one in the morning and one in the evening, with one-to-one support and help with college interviews.',
        towns: ['edderby'],
        starts: 21,
        months: 11,
        partners: [
          ['Hollinsea College', 'Tutors, exams and progression places', true],
          ['Edderby Colliery Welfare Hall', 'Rooms', true],
          ['Edderby business park employers group', 'Interview practice and job tasters', false],
        ],
        people: 40,
        groups: ['adults', 'outofwork', 'lowincome', 'carers'],
        reach: 'Through the pantry, the job club and the school gates.',
        together: 'Parents and grandparents learn alongside each other.',
        voice: 'Past learners act as course ambassadors and helped plan the timetable.',
        focus: {
          barriers: ['skills', 'confidence', 'device'],
          devices: [16, 'borrow', true],
          framework: true,
          aftercare: 'The college’s adult learning team, and our drop-in at the hall.',
        },
        outcomes: [
          ['Adults gain a maths or digital qualification', 'Exam results', 28],
          ['Adults move on to college or work', 'A follow-up call after six months', 15],
        ],
        lasting:
          'The college will keep a tutor in the village if we reach 28 qualifications this year.',
        budget: [
          ['Learner support worker', 'staff', 6_000],
          ['Sixteen loan laptops', 'equipment', 3_520],
          ['Childcare for learners', 'sessional', 1_600],
          ['Bus fares to college interviews', 'travel', 480],
          ['Exam fees', 'other', 400],
        ],
        others: [['Hollinsea College adult skills budget', 9_000, 'confirmed']],
        heard: 'website',
      },
      {
        ...sent(-55, 'Panel'),
        reviews: [
          assessed(
            TOM,
            [5, 'One adult in four with no qualifications: the strongest need in the round.'],
            [5, 'Real qualifications with a college place at the end.'],
            [4, 'Parents and grandparents learning side by side.'],
          ),
          assessed(
            GRACE,
            [5, 'The 2025 results show it works.'],
            [5, 'Clear route into the business park jobs.'],
            [3, 'Mostly one community, but it is the one that needs it.'],
          ),
          assessed(
            DEV,
            [4, 'Good evidence.'],
            [5, 'The college commitment makes it last.'],
            [4, 'Learning in the Welfare Hall brings the village in.'],
          ),
        ],
        decision: { outcome: 'accepted', amountMinor: 12_000_00 },
      },
    ),
    di(
      ['Sophie', 'Marley'],
      ['Low Fellgate Allotment Society', 'unincorporated_group', 'Allotment Lane', 3],
      [
        'Sensors in the soil',
        'Soil and weather sensors with a schools programme on data and growing food.',
      ],
      {
        role: 'Secretary',
        founded: 1946,
        staff: 0,
        volunteers: 30,
        income: 7_000,
        website: false,
        purpose:
          'We run 64 allotments and a community growing plot used by two schools and a mental health group.',
        policies: ['healthsafety', 'safeguarding', 'environment'],
        need: 'Plot holders want to save water in drier summers, and two schools want real data for science lessons.',
        activities:
          'Install soil and weather sensors across the site with an online dashboard, and run a schools programme where pupils analyse the data and plan the planting.',
        towns: ['lowfellgate'],
        starts: 40,
        months: 12,
        people: 220,
        groups: ['children', 'older', 'families'],
        reach: 'Through the two schools and the mental health group.',
        together: 'Retired plot holders mentor pupils.',
        voice: 'Plot holders voted for it at our annual meeting.',
        focus: {
          barriers: ['skills', 'confidence'],
          framework: false,
          aftercare: 'The society will keep the dashboard open to everyone.',
        },
        outcomes: [
          ['Pupils use real data in science', 'Teacher feedback', 180],
          ['Plot holders use less water', 'The site’s water meter', 40],
        ],
        lasting: 'The sensors last five years.',
        budget: [
          ['Twelve soil sensors and a weather station', 'equipment', 3_200],
          ['Dashboard subscription', 'software', 600],
          ['Schools programme sessions', 'sessional', 1_500],
          ['Classroom tablet', 'equipment', 200],
        ],
        safeguarding: 'School staff always come with pupils.',
        heard: 'newsletter',
      },
      {
        ...sent(-46, 'Panel'),
        reviews: [
          assessed(
            TOM,
            [3, 'A nice project, but the link to digital exclusion is thin.'],
            [4, 'Pupils will genuinely learn to work with data.'],
            [4, 'Plot holders mentoring pupils works well.'],
          ),
          assessed(
            GRACE,
            [3, 'Better suited to an environment fund.'],
            [3, 'The dashboard may not outlast the subscription.'],
            [4, 'Good mix of ages.'],
          ),
        ],
        decision: { outcome: 'waitlisted' },
      },
    ),
    di(
      ['Owen', 'Proudlock'],
      ['Hollinsea Sea Cadets', 'registered_charity', 'The Quay', 0],
      [
        'Navigation and drones',
        'GPS, charting and drone skills for cadets, leading to recognised qualifications.',
      ],
      {
        role: 'Unit chair',
        founded: 1941,
        staff: 0,
        volunteers: 16,
        income: 21_000,
        purpose:
          'A sea cadet unit for 10 to 18 year olds, offering boating, navigation and leadership.',
        policies: [
          'safeguarding',
          'equality',
          'dataprotection',
          'healthsafety',
          'volunteering',
          'complaints',
        ],
        need: 'The offshore wind and port industries off Hollinsea need people with navigation, GPS and drone skills, but cadets from the town rarely see a way into them.',
        activities:
          'Weekly sessions on electronic charting, GPS and drone flying, leading to drone pilot competency and navigation awards.',
        towns: ['hollinsea'],
        starts: 25,
        months: 12,
        partners: [['Hollinsea Port', 'Site visits and careers talks', false]],
        people: 45,
        groups: ['young', 'lowincome'],
        reach: 'Free places for cadets who get free school meals.',
        together: 'Cadets from all six villages train together.',
        voice: 'Cadets voted for drones.',
        focus: {
          barriers: ['skills', 'device'],
          framework: false,
          aftercare: 'The unit meets every week.',
        },
        outcomes: [
          ['Cadets gain drone pilot competency', 'Certificates', 20],
          ['Cadets visit offshore employers', 'Visits log', 45],
        ],
        lasting: 'The drones and charting kit stay with the unit.',
        budget: [
          ['Four training drones', 'equipment', 2_800],
          ['Electronic charting software', 'software', 600],
          ['Instructor course for two volunteers', 'training', 1_400],
          ['GPS units', 'equipment', 1_200],
        ],
        safeguarding:
          'The unit follows the national cadet safeguarding procedure, and every adult volunteer is DBS checked.',
        heard: 'website',
      },
      {
        ...sent(-42, 'Panel'),
        reviews: [
          assessed(
            DEV,
            [4, 'Clear link to the offshore jobs on the doorstep.'],
            [5, 'Recognised drone and navigation awards.'],
            [3, 'Cadets already mix across villages; the project adds little there.'],
          ),
          assessed(
            TOM,
            [4, 'Free places for cadets on free school meals is the right call.'],
            [4, 'Good use of the volunteers’ own instructor training.'],
            [3, 'Limited to existing cadets.'],
          ),
        ],
      },
    ),
  ],
};

const SFT_FORM = roundForm('skills', 1_000_00, 10_000_00);
const sft = applyTo(SFT_FORM);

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
  form: SFT_FORM,
  applications: [
    sft(
      ['Hannah', 'Pattison'],
      ['Hollinsea Makerspace', 'community_interest_company', 'Unit 4, Quayside Works', 0],
      [
        'Saturday electronics',
        'Saturday electronics and soldering for families, with kits to take home.',
      ],
      {
        role: 'Director',
        founded: 2018,
        staff: 1,
        volunteers: 20,
        income: 31_000,
        reserves: 5_000,
        purpose:
          'A community workshop on the quayside with 3D printers, a laser cutter and electronics benches, open to members and running workshops for all ages.',
        policies: ['safeguarding', 'equality', 'dataprotection', 'healthsafety', 'volunteering'],
        sofar:
          'Our monthly family electronics workshop has sold out every month for two years, with a waiting list.',
        need: 'Families on low incomes rarely come to paid workshops: we offer a few free places but cannot fund more. Local teachers say pupils get little practical electronics in school.',
        activities:
          'Fortnightly Saturday sessions for 12 families: soldering, circuits and microcontrollers, with a kit to take home each time. Twenty sessions in all, ending in a showcase.',
        towns: ['hollinsea'],
        starts: 35,
        months: 10,
        people: 80,
        groups: ['families', 'children', 'young', 'lowincome'],
        reach: 'Free places are reserved through the schools’ family workers.',
        together: 'Parents and children learn together, mixing families from across the town.',
        voice: 'Families who came to our workshops chose the projects.',
        focus: {
          skills: ['electronics', 'coding', 'making'],
          level: 'first',
          qualification: 'Makerspace electronics certificate, levels 1 and 2',
          pathway:
            'Families can join the makerspace at a reduced rate, and young people can join our Tuesday youth makers and the college’s engineering tasters.',
          employers:
            'Engineers from two local electronics firms will judge the showcase and offer workplace visits.',
        },
        outcomes: [
          ['Children and parents build a working circuit', 'Kits completed', 70],
          ['Families keep making at home', 'A follow-up survey', 40],
        ],
        lasting: 'Volunteers trained in the sessions will run them afterwards.',
        budget: [
          ['Take-home kits, 240 of them', 'equipment', 2_160],
          ['Workshop leader', 'sessional', 1_200],
          ['Soldering stations', 'equipment', 440],
          ['Refreshments', 'food', 200],
        ],
        safeguarding:
          'Children always come with a parent or carer. Our director is the safeguarding lead, and staff are DBS checked.',
        heard: 'newsletter',
      },
      sent(-15),
    ),
    sft(
      ['Daniel', 'Oyelaran'],
      ['Brantmoor Enterprise Hub', 'company_limited_by_guarantee', '20 Station Road', 1],
      [
        'Start-up bootcamp',
        'An eight-week course in starting a business online, with mentors from local firms.',
      ],
      {
        role: 'Chief executive',
        founded: 2012,
        staff: 6,
        volunteers: 25,
        income: 240_000,
        reserves: 60_000,
        purpose:
          'Business support, co-working and start-up loans for people in the north of the borough, especially those starting a business from unemployment.',
        policies: [
          'safeguarding',
          'equality',
          'dataprotection',
          'healthsafety',
          'volunteering',
          'complaints',
        ],
        sofar:
          'Our in-person start-up course has helped 140 people since 2019, and 58 of their businesses are still trading.',
        need: 'Most new businesses now sell online, but people from Brantmoor rarely have online marketing or shop skills. Four in ten of our enquiries come from people out of work.',
        activities:
          'Two eight-week bootcamps, on Tuesday evenings and Saturday mornings: business planning, building a website and online shop, social media marketing and bookkeeping software. Each participant has a mentor from a local firm for six months.',
        towns: ['brantmoor', 'online'],
        starts: 45,
        months: 9,
        partners: [
          ['Northgate Chamber of Trade', 'Mentors', true],
          ['Kettlewick Credit Union', 'Small start-up loans', true],
        ],
        people: 30,
        groups: ['adults', 'outofwork', 'youngadults', 'newarrivals'],
        reach: 'Referrals from the Jobcentre, Hollinsea Refugee Welcome and the credit union.',
        together: 'Owners of established firms paired with first-time founders.',
        voice: 'Past participants shaped what the course covers.',
        focus: {
          skills: ['enterprise', 'work', 'data'],
          level: 'building',
          pathway:
            'Participants can use our co-working space free for three months and apply for a start-up loan.',
          employers: 'Twelve local business owners will mentor participants.',
        },
        outcomes: [
          ['People launch a business', 'Businesses trading after six months', 12],
          ['People build an online shop or website', 'Sites live by the end of the course', 25],
        ],
        lasting: 'Mentors stay in touch through our alumni network.',
        budget: [
          ['Course tutor, 16 sessions', 'sessional', 3_200],
          ['Mentor coordinator, part time', 'staff', 3_600],
          ['Website platform subscriptions for participants, six months', 'software', 1_500],
          ['Childcare and travel for participants', 'travel', 800],
          ['Publicity', 'publicity', 400],
        ],
        others: [
          ['Brantmoor Enterprise Hub', 2_000, 'confirmed'],
          ['Northern Coast Community Trust', 4_000, 'applied'],
        ],
        vat: true,
        heard: 'website',
      },
      sent(-12),
    ),
    sft(
      ['Chloe', 'Wardle'],
      ['Coldwell Staithes Primary PTA', 'unincorporated_group', 'School Lane', 2],
      ['Science club kits', 'Kits and training so parents can run a weekly science club.'],
      {
        role: 'PTA chair',
        orgType: 'school',
        founded: 2009,
        staff: 0,
        volunteers: 9,
        income: 5_800,
        website: false,
        purpose: 'We raise money for the school and run family events.',
        policies: ['safeguarding', 'dataprotection'],
        need: 'The school has no after-school science club, and the nearest one is in Hollinsea.',
        activities:
          'A weekly after-school science club for Years 3 to 6, run by trained parent volunteers with experiment kits.',
        towns: ['coldwell'],
        starts: 50,
        months: 9,
        people: 45,
        groups: ['children', 'families'],
        reach: 'Open to every pupil, and free.',
        together: 'Parents from across the village run it together.',
        voice: 'Pupils chose science in the school council’s survey.',
        focus: {
          skills: ['science', 'maths', 'making'],
          level: 'first',
          pathway: 'Pupils can carry on at the secondary school’s science club.',
        },
        outcomes: [['Pupils enjoy science and want more', 'A pupil survey', 40]],
        lasting: 'The kits will last several years.',
        budget: [
          ['Experiment kits', 'equipment', 1_400],
          ['Training for parent volunteers', 'training', 500],
          ['Safety equipment', 'equipment', 300],
        ],
        safeguarding:
          'The school’s designated safeguarding lead oversees the club, and the school DBS checks every volunteer.',
        heard: 'council',
      },
      sent(-10),
    ),
    sft(
      ['Imran', 'Akhtar'],
      ['Kettlewick Mosque Education Trust', 'registered_charity', '15 Mill Street', 4],
      [
        'Homework and coding club',
        'A homework club with coding sessions, open to every child in the street.',
      ],
      {
        role: 'Trustee',
        founded: 2008,
        staff: 2,
        volunteers: 14,
        income: 38_000,
        purpose:
          'Supplementary education and community activities for families in Kettlewick, open to everyone.',
        policies: ['safeguarding', 'equality', 'dataprotection', 'healthsafety', 'volunteering'],
        need: 'Many children on Mill Street have no quiet place or computer for homework, and the Academy says homework often goes undone.',
        activities:
          'Four evenings a week: homework help, then coding sessions on two of them, open to every child in the street.',
        towns: ['kettlewick'],
        starts: 40,
        months: 10,
        partners: [['Kettlewick Academy', 'Sets homework online and talks to us', true]],
        people: 50,
        groups: ['children', 'young', 'families', 'lowincome'],
        reach: 'Leaflets through every door. It is open to all faiths and none.',
        together: 'Children of different backgrounds from the same street.',
        voice: 'Parents asked for it at a street meeting.',
        focus: {
          skills: ['coding', 'maths'],
          level: 'first',
          pathway: 'Older children can join the Academy’s computing club and become helpers.',
        },
        outcomes: [
          ['Children complete homework', 'Teacher feedback', 45],
          ['Children write simple programs', 'Projects completed', 30],
        ],
        lasting: 'Older children become volunteer helpers.',
        budget: [
          ['Ten laptops', 'equipment', 2_800],
          ['Coding tutor', 'sessional', 2_600],
          ['Snacks', 'food', 800],
          ['Software and printing', 'software', 600],
        ],
        safeguarding:
          'A trustee is the designated safeguarding lead, every volunteer is DBS checked, and two adults are always present.',
        heard: 'word',
      },
      sent(-8),
    ),
    sft(
      ['Ruth', 'Wilkinson'],
      [
        'Coldwell Staithes Coastal Rangers',
        'charitable_incorporated_organisation',
        'Dune Cottage',
        2,
      ],
      [
        'Drones for the dunes',
        'Young people learn to survey the eroding dunes with drones and turn the images into data the council uses.',
      ],
      {
        role: 'Ranger coordinator',
        founded: 2014,
        staff: 2,
        volunteers: 35,
        income: 67_000,
        reserves: 12_000,
        purpose:
          'Volunteers who look after the dunes, rock pools and cliff paths between Coldwell Staithes and Hollinsea, and run beach schools for local children.',
        policies: [
          'safeguarding',
          'equality',
          'dataprotection',
          'healthsafety',
          'volunteering',
          'environment',
        ],
        need: 'The dunes north of the village lost several metres in last winter’s storms. The council needs regular surveys but cannot pay for them, and young people in the village have no route into the green jobs the coast is creating.',
        activities:
          'A two-term course for 16 to 24 year olds: flying survey drones, mapping, and processing images into erosion data, with a monthly survey shared with the council’s coastal team.',
        towns: ['coldwell', 'hollinsea'],
        starts: 45,
        months: 10,
        partners: [
          ['Hollinsea Borough Council coastal team', 'Uses the data and offers placements', true],
          ['Hollinsea College', 'Mapping software and tutor support', true],
        ],
        people: 24,
        groups: ['youngadults', 'young', 'outofwork'],
        reach: 'Through the youth project, the college and the Jobcentre youth hub.',
        together:
          'Young people work alongside long-standing volunteers, many of them retired, who know the coast.',
        voice: 'Our youth rangers group asked for drone training.',
        focus: {
          skills: ['green', 'data', 'science'],
          level: 'advanced',
          qualification: 'Drone pilot competency certificate',
          pathway:
            'Survey and environmental apprenticeships with the council and offshore wind contractors, or the college’s environmental science course.',
          employers:
            'A coastal survey firm will give two days’ work experience to each participant.',
        },
        outcomes: [
          ['Young people qualify as drone pilots', 'Certificates', 18],
          ['The council gets monthly dune surveys', 'Surveys delivered', 10],
        ],
        lasting: 'The drones stay with the rangers, and trained rangers will teach the next group.',
        budget: [
          ['Two survey drones with spare batteries', 'equipment', 3_400],
          ['Drone pilot training and certificates', 'training', 2_600],
          ['Mapping software licence', 'software', 900],
          ['Travel and kit for participants', 'travel', 900],
        ],
        others: [['Coldwell Offshore Wind community fund', 2_500, 'applied']],
        safeguarding:
          'Our coordinator is the safeguarding lead. Under-18s are always with two DBS-checked staff, and flying follows a written risk assessment.',
        risks: [['Weather stops flying', 'high', 'Spare flying dates each month']],
        heard: 'funder',
      },
      sent(-9),
    ),
    sft(
      ['Beth', 'Robson'],
      ['Low Fellgate Community Café', 'community_interest_company', '1 Fellgate Parade', 3],
      [
        'Barista to business',
        'Barista and till-system training for young people out of work, with paid placements.',
      ],
      {
        role: 'Café manager',
        founded: 2016,
        staff: 5,
        volunteers: 12,
        income: 140_000,
        reserves: 15_000,
        purpose:
          'A social enterprise café on Fellgate Parade that trains young people out of work.',
        policies: [
          'safeguarding',
          'equality',
          'dataprotection',
          'healthsafety',
          'volunteering',
          'complaints',
        ],
        sofar: 'Since 2018, 34 young people have trained with us and 21 have gone into work.',
        need: 'Youth unemployment in Low Fellgate is twice the borough’s rate, and local employers say young applicants lack experience of tills, stock systems and customers.',
        activities:
          'Three 12-week programmes for eight young people each: barista skills, till and stock systems, food hygiene and customer service, followed by an eight-week paid placement.',
        towns: ['lowfellgate'],
        starts: 30,
        months: 10,
        people: 24,
        groups: ['youngadults', 'outofwork', 'lowincome'],
        reach: 'Through the Jobcentre youth hub and the youth project.',
        together: 'Trainees serve the whole estate, and regulars of every age get to know them.',
        voice: 'Former trainees designed the course.',
        focus: {
          skills: ['work', 'enterprise', 'maths'],
          level: 'advanced',
          qualification: 'Level 2 food hygiene certificate and a barista skills certificate',
          pathway: 'Into hospitality jobs: two partner employers guarantee interviews.',
          employers: 'Harbourside Hotel and Fellgate Bakery guarantee every trainee an interview.',
        },
        outcomes: [
          ['Trainees gain qualifications', 'Certificates', 22],
          ['Trainees go into work or training', 'A follow-up after three months', 15],
        ],
        lasting: 'The café’s trading income pays for one trainee place each year.',
        budget: [
          ['Trainee placement wages', 'staff', 5_200],
          ['Trainer time', 'staff', 1_600],
          ['Food hygiene courses', 'training', 600],
          ['Uniforms and travel', 'travel', 600],
        ],
        heard: 'website',
      },
      sent(-6),
    ),
    sft(
      ['Joanne', 'Brough'],
      ['Pit Lane Women in Engineering', 'community_interest_company', '14 Pit Lane', 5],
      [
        'Back into engineering',
        'Computer-aided design and welding taster courses for women returning to work, with employer visits.',
      ],
      {
        role: 'Founder and director',
        founded: 2022,
        staff: 1,
        volunteers: 7,
        income: 24_000,
        purpose:
          'Women engineers, most of them retired, who help women into engineering and manufacturing jobs in the coast’s growing industries.',
        policies: ['safeguarding', 'equality', 'dataprotection', 'healthsafety'],
        sofar:
          'Our first taster course last spring had 11 women; four now have jobs at the business park.',
        need: 'Manufacturers on the Edderby business park cannot fill technician posts, yet very few women apply. Women we meet say they lack the confidence and the digital design skills.',
        activities:
          'Two ten-week courses: computer-aided design on laptops, a welding taster at the college, visits to three employers, and help with applications.',
        towns: ['edderby', 'hollinsea'],
        starts: 40,
        months: 8,
        partners: [
          ['Hollinsea College', 'Welding workshop and tutor', true],
          ['Edderby business park employers group', 'Visits and interviews', true],
        ],
        people: 24,
        groups: ['adults', 'outofwork', 'carers'],
        reach: 'School gates, the job club and the women’s group at the Welfare Hall.',
        together: 'Women of different ages and backgrounds, mentored by retired engineers.',
        voice: 'Women from the first course chose the times to fit school hours.',
        focus: {
          skills: ['making', 'work', 'maths'],
          level: 'building',
          qualification: 'Level 1 certificate in computer-aided design',
          pathway: 'Technician apprenticeships and jobs at the business park.',
          employers: 'Three manufacturers host visits and interview every woman who completes.',
        },
        outcomes: [
          ['Women gain a design qualification', 'Certificates', 18],
          ['Women go into engineering jobs or apprenticeships', 'Follow-up at six months', 8],
        ],
        lasting: 'Graduates join our mentoring network for the next group.',
        budget: [
          ['Course tutor', 'sessional', 3_800],
          ['Eight design laptops', 'equipment', 3_200],
          ['Design software licences', 'software', 600],
          ['Childcare', 'sessional', 1_200],
          ['Travel to employers', 'travel', 400],
        ],
        heard: 'event',
      },
      sent(-5),
    ),
    sft(
      ['Ian', 'Scorer'],
      ['Edderby Colliery Brass Band', 'registered_charity', 'Band Room, Front Street', 5],
      [
        'Music tech for the band',
        'Recording and music software sessions so young band members can produce and share their music.',
      ],
      {
        role: 'Band secretary',
        founded: 1890,
        staff: 0,
        volunteers: 18,
        income: 14_000,
        purpose: 'A community brass band, with a youth band and free lessons for children.',
        policies: ['safeguarding', 'equality', 'dataprotection'],
        need: 'Young players leave the band at around 16. They tell us they want to make the music they listen to, and nobody locally teaches music technology.',
        activities:
          'Fortnightly sessions in the band room: recording, mixing and producing, and sharing tracks online.',
        towns: ['edderby'],
        starts: 35,
        months: 10,
        people: 25,
        groups: ['young', 'youngadults'],
        reach: 'Through the youth band and the Academy’s music department.',
        together: 'Young producers record the senior band, who are mostly over 50.',
        voice: 'The youth band asked for it.',
        focus: {
          skills: ['creative', 'coding'],
          level: 'first',
          qualification: 'Music technology award, grade 1',
          pathway: 'The college’s music technology course.',
        },
        outcomes: [
          ['Young players stay in the band past 16', 'Membership records', 12],
          ['Young people produce and release tracks', 'Tracks published', 20],
        ],
        lasting: 'The kit stays in the band room.',
        budget: [
          ['Laptop and recording interface', 'equipment', 1_500],
          ['Microphones', 'equipment', 700],
          ['Tutor', 'sessional', 1_100],
          ['Software licences', 'software', 200],
        ],
        safeguarding: 'The band’s welfare officer leads on safeguarding; tutors are DBS checked.',
        heard: 'word',
      },
      sent(-3),
    ),
    sft(
      ['Kieran', 'Lowes'],
      ['Low Fellgate Bike Hub', 'community_benefit_society', 'Unit 2, Fellgate Parade', 3],
      [
        'E-bike mechanics',
        'Bike and e-bike repair training for young people, fixing donated bikes for people who need cheap transport to work.',
      ],
      {
        role: 'Workshop lead',
        founded: 2021,
        staff: 2,
        volunteers: 16,
        income: 44_000,
        reserves: 6_000,
        purpose:
          'A community bike workshop that repairs and sells donated bikes cheaply and teaches people to fix their own.',
        policies: ['safeguarding', 'healthsafety', 'volunteering', 'environment'],
        sofar: 'We have trained 15 volunteers to basic mechanic level since 2021.',
        need: 'The bus to the business park takes an hour; many young people turn down jobs because they cannot get there. E-bike repair is a growing trade, and nobody local teaches it.',
        activities:
          'A weekly workshop for 16 to 25 year olds: bike mechanics, then e-bike batteries, motors and diagnostics software. Repaired bikes go at low cost to people starting work.',
        towns: ['lowfellgate', 'brantmoor'],
        starts: 30,
        months: 12,
        people: 30,
        groups: ['youngadults', 'young', 'outofwork', 'lowincome'],
        reach: 'Through the youth project and the job club.',
        together: 'Retired mechanics teach young trainees.',
        voice: 'Our volunteers asked to learn e-bike repair.',
        focus: {
          skills: ['green', 'electronics', 'work'],
          level: 'building',
          qualification: 'Cycle mechanic certificate, level 2',
          pathway: 'Jobs at bike shops and the council’s e-bike hire scheme.',
          employers: 'Two bike shops will offer placements.',
        },
        outcomes: [
          ['Young people qualify as mechanics', 'Certificates', 12],
          ['People get a bike to get to work', 'Bikes sold', 60],
        ],
        lasting: 'Trained mechanics will volunteer and teach.',
        budget: [
          ['Tutor, 48 sessions', 'sessional', 2_880],
          ['E-bike diagnostic tools and software', 'equipment', 1_420],
          ['Certification fees', 'training', 1_200],
          ['Workshop tools', 'equipment', 900],
        ],
        safeguarding: 'Our workshop lead is the safeguarding lead; volunteers are DBS checked.',
        heard: 'social',
      },
      sent(-2),
    ),
    sft(
      ['Nina', 'Gallagher'],
      ['Hollinsea Refugee Welcome', 'charitable_incorporated_organisation', '7 Chapel Row', 0],
      [
        'Digital first steps',
        'Phones, data and first lessons for families newly settled in the town.',
      ],
      {
        role: 'Volunteer coordinator',
        founded: 2016,
        staff: 2,
        volunteers: 40,
        income: 62_000,
        reserves: 10_000,
        purpose:
          'Welcome and practical support for refugees and asylum seekers settling in Hollinsea.',
        policies: [
          'safeguarding',
          'equality',
          'dataprotection',
          'healthsafety',
          'volunteering',
          'complaints',
        ],
        need: 'Families arrive with no phone or data, yet every service, from school places to job searches, is online.',
        activities:
          'Each newly settled family gets a phone, six months’ data and three first lessons with an interpreter, then a weekly job skills session.',
        towns: ['hollinsea'],
        starts: 30,
        months: 12,
        people: 40,
        groups: ['newarrivals', 'english', 'families', 'adults'],
        reach: 'The council refers every family it resettles.',
        together: 'Volunteers from the town help each family.',
        voice: 'Families told us phones come first.',
        focus: {
          skills: ['work', 'enterprise'],
          level: 'first',
          pathway: 'English classes at the college, and our job club.',
          employers: 'Two employers run mock interviews.',
        },
        outcomes: [
          ['Families use services online', 'A checklist', 35],
          ['Adults apply for jobs or courses online', 'Our log', 20],
        ],
        lasting: 'Our volunteers will carry on the weekly sessions.',
        budget: [
          ['Twenty smartphones', 'equipment', 2_400],
          ['Data, six months', 'connectivity', 1_200],
          ['Interpreters', 'sessional', 1_200],
          ['Travel', 'travel', 400],
        ],
        safeguarding:
          'Some people we support are adults at risk. Our coordinator leads on safeguarding; volunteers are trained and DBS checked.',
        heard: 'council',
      },
      sent(-1),
    ),
    sft(
      JORDAN,
      DIGITAL_DEN,
      [
        'Coding club for Year 7s',
        'A weekly club for children starting secondary school, run by the young volunteers who refurbish our laptops.',
      ],
      {
        ...theDen,
        sofar:
          'Our young volunteers already teach each other coding on refurbished laptops on Friday nights.',
        need: 'Year 7 is when many children from Brantmoor fall behind in computing: the Academy says fewer than one in ten from our area takes it at GCSE.',
        activities:
          'A weekly club after school on Thursdays at the Den, for 20 Year 7 pupils, run by our young volunteers with a tutor.',
        towns: ['brantmoor'],
        starts: 60,
        months: 9,
        partners: [['Brantmoor Academy', 'Refers pupils', false]],
        people: 20,
        groups: ['young', 'lowincome'],
        reach: 'Through the primary schools, before children move up.',
        together: 'Teenage volunteers mentor younger children.',
        voice: 'Our young volunteers designed it.',
        focus: {
          skills: ['coding', 'making'],
          level: 'first',
          pathway: 'Pupils can become Den volunteers at 14.',
        },
        outcomes: [['Pupils are confident in computing', 'A survey', 18]],
        lasting: 'Volunteers will keep the club going.',
        budget: [
          ['Tutor', 'sessional', 3_000],
          ['Microcontroller kits', 'equipment', 1_800],
          ['Snacks', 'food', 600],
          ['Volunteer expenses', 'volunteers', 600],
        ],
        safeguarding: 'As for our family laptop project.',
      },
      // Jordan has got as far as who the club is for.
      { startedAt: fromSeeding(-2, '20:30'), stage: 'Intake', sections: 5 },
    ),
    sft(
      ['Megan', 'Thirlwell'],
      ['Kettlewick Scouts', 'registered_charity', 'Scout Hut, Moor Road', 4],
      ['Digital maker badges', 'Equipment for scouts to earn digital maker and coding badges.'],
      {
        role: 'Group scout leader',
        founded: 1922,
        staff: 0,
        volunteers: 15,
        income: 11_000,
        website: false,
        purpose: 'A scout group for 6 to 18 year olds in Kettlewick.',
        policies: ['safeguarding', 'equality', 'dataprotection', 'healthsafety', 'volunteering'],
        need: 'Our scouts want to earn digital badges, but we have no equipment.',
        activities: 'Weekly digital making in the scout hut.',
        towns: ['kettlewick'],
        starts: 50,
        months: 9,
        people: 60,
        groups: ['children', 'young'],
        reach: 'Our scouts and their friends.',
        together: 'Sections of different ages work together.',
        voice: 'Scouts chose the badges.',
        focus: {
          skills: ['coding', 'making'],
          level: 'first',
          qualification: 'Digital maker and coding badges',
          pathway: 'Explorer scouts.',
        },
        outcomes: [['Scouts earn digital badges', 'Badges awarded', 40]],
        lasting: 'The kit stays in the hut.',
        budget: [['Laptops and kits', 'equipment', 2_500]],
        safeguarding: 'National scouting safeguarding rules apply.',
      },
      // Megan has got as far as the organisation.
      { startedAt: fromSeeding(-4, '18:05'), stage: 'Intake', sections: 2 },
    ),
    sft(
      ['Adam', 'Snaith'],
      ['Brantmoor Tenants Association', 'unincorporated_group', 'Community Flat, Moor House', 1],
      [
        'Online for every flat',
        'Help every flat in the block get online, with digital champions on each floor.',
      ],
      {
        role: 'Chair',
        founded: 1987,
        staff: 0,
        volunteers: 12,
        income: 2_400,
        website: false,
        purpose:
          'We represent the 180 households in Moor House and run a community flat with a food cupboard, coffee mornings and a homework room.',
        policies: ['safeguarding', 'equality', 'dataprotection'],
        contactBy: 'phone',
        need: 'The housing association now handles repairs and rent online, and our door-knock found 70 of 180 flats with no broadband. Many residents are out of work and need digital skills to apply for jobs.',
        activities:
          'Train one digital champion on each of the 14 floors, run weekly job skills sessions in the community flat, and help every household find low-cost broadband.',
        towns: ['brantmoor'],
        starts: 40,
        months: 12,
        partners: [
          ['Moorside Housing Association', 'Social tariff broadband and a room', true],
          ['Brantmoor Enterprise Hub', 'A session on self-employment', false],
        ],
        people: 180,
        groups: ['adults', 'outofwork', 'older', 'lowincome', 'disabled'],
        reach: 'The champions knock on every door on their floor.',
        together: 'Neighbours who have lived side by side for years without speaking.',
        voice: 'Residents voted for this at our annual meeting.',
        focus: {
          skills: ['work', 'data'],
          level: 'first',
          qualification: 'Essential digital skills certificate, entry level',
          pathway: 'The job club at Brantmoor Enterprise Hub and courses at the college.',
        },
        outcomes: [
          ['Households get online', 'Broadband sign-ups', 60],
          ['Residents apply for jobs online', 'Session log', 40],
        ],
        lasting: 'The 14 champions will stay on their floors after the grant ends.',
        budget: [
          ['Digital champion training, 14 people', 'training', 2_800],
          ['Six laptops for the community flat', 'equipment', 2_400],
          ['Session tutor', 'sessional', 1_400],
          ['Refreshments', 'food', 400],
        ],
      },
      // Adam has reached the budget, with keeping people safe and the declaration to go.
      { startedAt: fromSeeding(-1, '12:40'), stage: 'Intake', sections: 8 },
    ),
    sft(
      ['Craig', 'Middleton'],
      ['Hollinsea Bay Tech', 'other', 'Suite 3, Harbour Chambers', 0],
      ['Coding bootcamp', 'A paid coding bootcamp for local adults, run by our software company.'],
      {
        role: 'Managing director',
        orgType: 'business',
        founded: 2023,
        staff: 4,
        volunteers: 0,
        income: 310_000,
        purpose: 'A software company.',
        policies: ['dataprotection'],
        need: 'Local adults need coding skills.',
        activities: 'A twelve-week bootcamp.',
        towns: ['hollinsea'],
        starts: 30,
        months: 3,
        people: 12,
        groups: ['adults'],
        reach: 'Online advertising.',
        together: 'Not applicable.',
        voice: 'Not yet.',
        focus: { skills: ['coding'], level: 'advanced', pathway: 'Jobs at our company.' },
        outcomes: [['People learn to code', 'Tests', 12]],
        lasting: 'Graduates may join us.',
        budget: [['Trainer', 'staff', 9_000]],
      },
      // Stopped by the eligibility questions: a business that shares its profits.
      { startedAt: fromSeeding(-3, '11:15'), stage: 'Intake', sections: 1 },
    ),
    sft(
      ['Marian', 'Coates'],
      ['Kettlewick Repair Shed', 'unincorporated_group', 'The Old Net Store, Harbour Lane', 4],
      ['Mend and learn', 'Evening sessions where people learn to mend bikes, lamps and kettles.'],
      {
        role: 'Secretary',
        founded: 2020,
        staff: 0,
        volunteers: 11,
        income: 6_800,
        purpose: 'A shed where people mend things for each other instead of throwing them out.',
        policies: ['safeguarding', 'volunteering'],
        need: 'People keep asking us to teach them, and we have only one bench.',
        activities: 'Two evenings a week, with a different thing to mend each month.',
        towns: ['kettlewick'],
        starts: 45,
        months: 8,
        people: 30,
        groups: ['adults'],
        reach: 'A poster in the shop, and word of mouth on the quay.',
        together: 'Retired fitters teach people who have never held a spanner.',
        voice: 'The people who come choose what we mend next.',
        focus: { skills: ['making'], level: 'first', pathway: 'Helping to run a bench.' },
        outcomes: [['People can mend things at home', 'What they bring back working', 20]],
        lasting: 'The benches and tools stay in the shed.',
        budget: [['Benches and hand tools', 'equipment', 2_600]],
      },
      // Marian started early and has not been back this week.
      { startedAt: fromSeeding(-11, '19:20'), stage: 'Intake', sections: 3 },
    ),
    sft(
      ['Imran', 'Sadiq'],
      ['Brantmoor Film Night', 'unincorporated_group', 'Brantmoor Institute, Chapel Street', 1],
      ['Make a short film', 'Ten weeks for teenagers to write, shoot and cut a short film.'],
      {
        role: 'Organiser',
        founded: 2017,
        staff: 0,
        volunteers: 8,
        income: 9_200,
        purpose: 'A monthly film night, and a chance for young people to make their own.',
        policies: ['safeguarding', 'equality'],
        need: 'Nothing in Brantmoor lets young people try film or sound.',
        activities: 'Ten Saturdays, ending with a screening for families.',
        towns: ['brantmoor'],
        starts: 60,
        months: 4,
        people: 16,
        groups: ['young'],
        reach: 'Through the youth club and the school.',
        together: 'Two schools that never mix will share a crew.',
        voice: 'The crew picks the story.',
        focus: { skills: ['creative'], level: 'first', pathway: 'The college media course.' },
        outcomes: [['Young people finish a film', 'The screening', 16]],
        lasting: 'The cameras stay with the film night.',
        budget: [['Two cameras and a microphone', 'equipment', 1_900]],
      },
      // Imran has described the project, with who it is for and the money to go.
      { startedAt: fromSeeding(-6, '16:50'), stage: 'Intake', sections: 4 },
    ),
  ],
};

/**
 * Digital Inclusion Fund, Early 2026: closed seven and a half months ago,
 * every decision released. Its four awards are half way through, so the
 * finance and progress report screens have payments made and due, and
 * reports in every state (awards.ts).
 */
const spring2026: Round = {
  title: 'Early 2026',
  opensAt: fromSeeding(-270, '09:00'),
  closesAt: fromSeeding(-230, '17:00'),
  timezone: 'Europe/London',
  budgetMinor: 60_000_00,
  awardMinMinor: 2_000_00,
  awardMaxMinor: 15_000_00,
  latePolicy: 'accept_and_flag',
  stages,
  form: DI_FORM,
  reviewers: [TOM, GRACE, DEV],
  applications: [
    di(
      ['Derek', 'Pattinson'],
      ['Hollinsea Men’s Shed', 'unincorporated_group', 'Unit 4, Quay Workshops', 0],
      [
        'Fix it, then learn it',
        'A weekly repair café where members refurbish donated laptops and phones, then teach their owners to use them.',
      ],
      {
        role: 'Chair',
        founded: 2017,
        staff: 0,
        volunteers: 22,
        income: 9_800,
        purpose:
          'A workshop where older men, many retired or out of work, make and mend things together and look out for each other.',
        policies: ['safeguarding', 'healthsafety', 'volunteering'],
        need: 'Our members and their families bring us broken phones and laptops they cannot afford to replace, and many of them do not know how to use the devices they have.',
        activities:
          'A Saturday repair café for 40 weeks: members refurbish donated devices, then sit with each new owner for their first hour online.',
        towns: ['hollinsea'],
        starts: -200,
        months: 12,
        people: 120,
        groups: ['older', 'outofwork', 'lowincome'],
        reach: 'Through the food bank, the job centre and word of mouth in the shed.',
        together: 'Members who fix devices teach the people who bring them in.',
        voice: 'Members chose the repair café over a computer course.',
        focus: {
          barriers: ['device', 'skills', 'cost'],
          devices: [60, 'keep', true],
          framework: false,
          aftercare: 'The repair café carries on, paid for by small donations.',
        },
        outcomes: [
          ['People own a working device', 'Devices handed over', 60],
          ['People feel able to use it', 'A follow-up call', 45],
        ],
        lasting: 'Members keep the repair skills, and the café keeps running.',
        budget: [
          ['Spare parts and batteries', 'equipment', 2_600],
          ['Data erasure software', 'software', 300],
          ['Workshop rent, Saturdays', 'venue', 2_400],
          ['Volunteer travel', 'volunteers', 1_100],
        ],
        safeguarding: 'Two members are DBS checked and every session has a lead.',
        heard: 'funder',
      },
      {
        ...sent(-236, 'Panel'),
        reviews: [
          assessed(
            TOM,
            [4, 'Food bank referrals show the need.'],
            [3, 'The first hour is good; little after it.'],
            [4, 'Fixers and owners meet across generations.'],
          ),
        ],
        decision: { outcome: 'accepted', amountMinor: 6_000_00, released: true },
      },
    ),
    di(
      ['Aisha', 'Rahman'],
      ['Low Fellgate Young Carers', 'charitable_incorporated_organisation', '9 Mill Street', 3],
      [
        'Connected carers',
        'Tablets, data and an evening club so young carers can keep up with school work and talk to each other.',
      ],
      {
        role: 'Project manager',
        founded: 2014,
        staff: 3,
        volunteers: 11,
        income: 96_000,
        purpose:
          'Support, respite and a voice for children and young people who care for someone at home.',
        policies: ['safeguarding', 'equality', 'dataprotection'],
        need: 'A third of the young carers we support have no device of their own and miss homework set online.',
        activities:
          'Forty tablets with a year of data, and a weekly online club where young carers do homework together with a youth worker.',
        towns: ['lowfellgate', 'online'],
        starts: -205,
        months: 12,
        people: 40,
        groups: ['young', 'carers'],
        reach: 'Schools and the council’s young carers service refer to us already.',
        together: 'The online club joins up young carers from different schools.',
        voice: 'Our young carers’ forum asked for this.',
        focus: {
          barriers: ['device', 'connection', 'cost'],
          devices: [40, 'keep', false],
          framework: true,
          aftercare: 'Families keep the tablets; we help them find a low-cost data plan.',
        },
        outcomes: [
          ['Young carers hand homework in on time', 'School reports', 30],
          ['Young carers feel less alone', 'A survey each term', 35],
        ],
        lasting: 'The club carries on as part of our weekly programme.',
        budget: [
          ['Forty tablets and cases', 'equipment', 5_200],
          ['A year of data for forty tablets', 'connectivity', 2_400],
          ['Youth worker, evening club', 'sessional', 1_900],
        ],
        safeguarding: 'Our designated lead reviews the online club’s rules each term.',
        heard: 'funder',
      },
      {
        ...sent(-237, 'Panel'),
        reviews: [
          assessed(
            GRACE,
            [5, 'Clear evidence from referrals and schools.'],
            [4, 'Homework support is concrete.'],
            [4, 'Brings carers from different schools together.'],
          ),
        ],
        decision: { outcome: 'accepted', amountMinor: 9_500_00, released: true },
      },
    ),
    di(
      ['Claire', 'Dobson'],
      ['Brantmoor Women’s Network', 'charitable_incorporated_organisation', '31 Station Road', 1],
      [
        'Back to work online',
        'Short courses for women returning to work: online applications, video interviews and staying safe online.',
      ],
      {
        role: 'Coordinator',
        founded: 2019,
        staff: 1,
        volunteers: 9,
        income: 31_000,
        purpose: 'A network that helps women in Brantmoor into work, training and public life.',
        policies: ['safeguarding', 'equality', 'dataprotection'],
        need: 'Women coming back to work after caring tell us every job application is now online and they do not know where to start.',
        activities: 'Three six-week courses a year in the community centre, with a crèche.',
        towns: ['brantmoor'],
        starts: -195,
        months: 12,
        people: 36,
        groups: ['adults', 'outofwork', 'families'],
        reach: 'Through the children’s centre, the job centre and our own members.',
        together: 'Each course mixes newer and longer-standing residents.',
        voice: 'Last year’s members designed the course outline.',
        focus: {
          barriers: ['skills', 'confidence', 'safety'],
          framework: true,
          aftercare: 'Members can come to our monthly job club.',
        },
        outcomes: [['Women apply for jobs online', 'Applications sent', 30]],
        lasting: 'Course materials stay with the network for future courses.',
        budget: [
          ['Course tutor', 'sessional', 2_400],
          ['Crèche', 'other', 1_500],
          ['Laptop hire', 'equipment', 700],
        ],
        safeguarding: 'Crèche staff are DBS checked and the centre’s policy applies.',
        heard: 'social',
      },
      {
        ...sent(-238, 'Panel'),
        reviews: [
          assessed(
            DEV,
            [4, 'Job centre figures back the need.'],
            [4, 'Practical, with a clear end point.'],
            [3, 'Mixing is mentioned but not planned.'],
          ),
        ],
        decision: { outcome: 'accepted', amountMinor: 4_000_00, released: true },
      },
    ),
    di(
      ['Joe', 'Tait'],
      [
        'Coldwell Staithes Mission Hall Trust',
        'charitable_incorporated_organisation',
        'The Mission Hall, Fish Quay',
        2,
      ],
      [
        'Harbour online',
        'A drop-in at the mission hall where fishing families get online help with licences, benefits and keeping in touch at sea.',
      ],
      {
        role: 'Trustee',
        founded: 1998,
        staff: 2,
        volunteers: 15,
        income: 54_000,
        purpose: 'A meeting place and welfare service for the harbour community.',
        policies: ['safeguarding', 'dataprotection', 'healthsafety'],
        need: 'Licences, catch returns and benefits have all moved online, and crews at sea lose touch with home.',
        activities:
          'A drop-in three mornings a week with a digital helper, public Wi-Fi in the hall and tablets crews can borrow for trips.',
        towns: ['coldwell'],
        starts: -190,
        months: 12,
        people: 150,
        groups: ['adults', 'families', 'lowincome'],
        reach: 'Everyone on the quay knows the hall; the harbour master hands out our leaflet.',
        together: 'Crews, families and retired fishermen meet over tea at the drop-in.',
        voice: 'The crews’ association asked for help with the online licence system.',
        focus: {
          barriers: ['skills', 'connection', 'device'],
          devices: [12, 'borrow', true],
          framework: false,
          aftercare: 'The hall keeps the Wi-Fi and the helper role from its own funds.',
        },
        outcomes: [
          ['Crews manage licences online', 'Drop-in records', 80],
          ['Families keep in touch at sea', 'A survey', 50],
        ],
        lasting: 'The Wi-Fi and the lending tablets stay in the hall.',
        budget: [
          ['Digital helper, three mornings a week', 'staff', 8_400],
          ['Hall Wi-Fi installation and a year’s service', 'connectivity', 2_200],
          ['Twelve rugged tablets', 'equipment', 2_400],
        ],
        safeguarding: 'Our safeguarding lead is a trustee; the helper is DBS checked.',
        heard: 'funder',
      },
      {
        ...sent(-239, 'Panel'),
        reviews: [
          assessed(
            TOM,
            [5, 'A real gap that nobody else fills.'],
            [3, 'Help is mostly done for people, not taught.'],
            [4, 'The hall already brings the harbour together.'],
          ),
        ],
        decision: { outcome: 'accepted', amountMinor: 12_500_00, released: true },
      },
    ),
    // Hollinsea's twin town across the North Sea (ADR 0063): the one payee
    // abroad, whose award waits in Payments to be paid to an IBAN.
    di(
      ['Maaike', 'Brouwer'],
      [
        'Stichting Vrienden van Hollinsea',
        'unincorporated_group',
        'Havenkade 14',
        { town: 'Westerduin', postcode: '9999 ZZ', countryCode: 'NL' },
      ],
      [
        'Twinned online',
        'Video link-ups between Hollinsea’s and Westerduin’s older residents, so twinning visits carry on between the summer exchanges.',
      ],
      {
        role: 'Chair',
        founded: 1987,
        staff: 0,
        volunteers: 11,
        income: 9_000,
        purpose:
          'The Westerduin side of the Hollinsea twinning, which runs a family exchange every summer.',
        policies: ['safeguarding', 'dataprotection'],
        need: 'Fewer older members can make the crossing each year, and the friendships fade between visits.',
        activities:
          'A monthly video afternoon in each town’s library, with volunteers on both sides setting up the call and helping people join from home.',
        towns: ['hollinsea'],
        starts: -150,
        months: 12,
        people: 40,
        groups: ['older'],
        reach: 'Through the twinning association’s members and the library in each town.',
        together: 'Residents of both towns meet every month, not once a year.',
        voice: 'Members who can no longer travel asked for it.',
        focus: {
          barriers: ['skills', 'confidence'],
          framework: false,
          aftercare: 'The libraries keep the video equipment for their own groups.',
        },
        outcomes: [['Older members keep in touch between visits', 'Attendance at each call', 30]],
        lasting: 'The libraries keep the equipment, and the volunteers know how to run the calls.',
        budget: [
          ['Video equipment for the library', 'equipment', 1_800],
          ['Volunteer helpers’ training', 'sessional', 700],
          ['Room hire', 'other', 500],
        ],
        safeguarding: 'Calls take place in the library with two volunteers present.',
        heard: 'funder',
      },
      {
        ...sent(-236, 'Panel'),
        reviews: [
          assessed(
            GRACE,
            [4, 'The twinning association’s members back the need.'],
            [4, 'Simple and cheap to run.'],
            [5, 'Brings the two towns together every month.'],
          ),
        ],
        decision: { outcome: 'accepted', amountMinor: 3_000_00, released: true },
      },
    ),
  ],
};

export const hollinsea: Wave1Tenant = {
  slug: 'hollinsea',
  steadyLinks: true,
  name: 'Hollinsea Community Foundation',
  theme: { brandColour: '#1d4e89', preset: 'rounded' },
  tools: [
    'grants',
    'crm',
    'assure',
    'forms',
    'privacy',
    'insight',
    'impact',
    'finance',
    'governance',
    'engage',
    'connect',
    'dca',
    'funds',
    'volunteers',
    'field',
    'passport',
    'people',
    'membership',
    'cases',
    'atlas',
    'fundraising',
  ],
  staff: [
    ['Maeve', 'Robson', 'tenant_admin'],
    ['Callum', 'Armstrong', 'programme_manager'],
    [...OFFICER, 'programme_manager'],
    ['Hannah', 'Bell', 'due_diligence_officer'],
    ['Sam', 'Teasdale', 'data_protection_lead'],
    ['Imogen', 'Shaw', 'analyst'],
    [...TOM, 'reviewer'],
    [...GRACE, 'reviewer'],
    [...DEV, 'reviewer'],
    ...caseStaff,
    // Last, so that everybody before them keeps their place.
    ...greeningAssessors.map(([given, family]) => [given, family, 'reviewer'] as const),
  ],
  programmes: [
    {
      title: 'Digital Inclusion Fund',
      summary:
        'Grants of £2,000 to £15,000 so that nobody in Hollinsea and the villages around it is shut out by not being online.',
      description:
        'We fund community groups that give people the devices, connection, skills and confidence to use the internet for work, learning, health and keeping in touch, and that bring neighbours together while they do it.',
      status: 'closed',
      rounds: [spring2026, digitalInclusion],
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
    coastCodePrize,
    netZeroChallenge,
    coastFellowships,
    harbourPot,
    greenCorners,
  ],
};
