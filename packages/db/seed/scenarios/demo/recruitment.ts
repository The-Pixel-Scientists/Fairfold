// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's jobs (#372), so Recruitment opens on a tool in use: a
// job being shortlisted without names, one at interview, one with an offer
// out, two taking applications, one waiting for approval to recruit, one
// still being written, and the ones filled or called off before them.
//
// Mark Hedley, whom a visitor to the demo can sign in as, has applied for
// two: one is being shortlisted, and one asks them to choose an interview.
// Grace Milburn, who assesses applications for grants, is on a panel too.
//
// Nothing is drawn at random, so two seeds on one day are the same. Every
// date is counted from the day the seed runs, and every name is invented.
// No row says what any check found: only that it was seen, when, by whom and
// at what level (ADR 0041). Whoever was not taken on longer ago than the
// foundation keeps records has already been cleared, as the nightly job
// would have done.

import { createHash } from 'node:crypto';

import { monitoringQuestions, parseDefinition } from '@pixel-scientists/domain/forms';
import type { Question } from '@pixel-scientists/domain/forms';
import { addDays, instantAt, todayIn } from '@pixel-scientists/domain/platform';
import { defineWorkflow, workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';

import { familyNames, givenNames } from '../../names.ts';
import { addPerson, personEmail, type PartWriter } from '../wave1/write.ts';
import { backdated, staffMember } from './desk.ts';

const DAY = 86_400_000;

/** The version candidates are shown, as modules/people/src/server/monitoring.ts serves it. */
const PRIVACY_NOTICE_VERSION = '1.0';
const ZONE = 'Europe/London';

/** Approval to recruit, as modules/people/src/contracts/workflow.ts ships it. */
export const shippedVacancyWorkflow = workflowDefinitionSchema.parse(
  defineWorkflow({
    key: 'people.vacancy',
    version: 1,
    sensitiveRead: false,
    states: [
      { id: 'asked', label: 'Waiting for approval' },
      { id: 'approved', label: 'Approved', terminal: true },
    ],
    initial: 'asked',
    transitions: [
      {
        from: 'asked',
        to: 'approved',
        label: 'Approve vacancy',
        permission: 'people.vacancies.approve',
        approval: 'approve_vacancy',
      },
    ],
    approvalSteps: [
      {
        id: 'approve_vacancy',
        label: 'Approve recruiting for a post',
        approveLabel: 'Approve vacancy',
        rejectLabel: 'Do not approve',
        permission: 'people.vacancies.approve',
        approvers: 1,
        minApprovers: 1,
        movesMoney: false,
      },
    ],
  }),
);

const STAGES = [
  [
    'sift',
    'Shortlisting',
    'sift',
    'We have your application. We read every one after the closing date.',
  ],
  ['interview', 'Interview', 'interview', 'We would like to interview you.'],
  ['offer', 'Offer', 'offer', 'We would like to offer you the job.'],
  ['hired', 'Hired', 'hired', 'You got the job.'],
  [
    'not_shortlisted',
    'Not shortlisted',
    'unsuccessful',
    'We are not taking your application further. Thank you for applying.',
  ],
  [
    'not_appointed',
    'Not appointed',
    'unsuccessful',
    'We have not offered you the job. Thank you for coming to an interview.',
  ],
  ['withdrawn', 'Withdrawn', 'withdrawn', 'You withdrew your application.'],
] as const;

type StageKey = (typeof STAGES)[number][0];

const LISTS = {
  contract: ['Permanent', 'Fixed term', 'Sessional', 'Secondment', 'Apprenticeship'],
  heard: [
    'Our website',
    'A jobs website',
    'Social media',
    'Someone who works here',
    'A newsletter or mailing list',
    'Another way',
  ],
  reason: [
    'Did not show the essential criteria',
    'Others showed the criteria more strongly',
    'Did not come to the interview',
    'Did not pass a check before starting',
    'The post was not filled',
  ],
  offer_check: ['Right to work', 'Two references', 'Criminal record check'],
  document: ['CV', 'Covering letter'],
  reference: [
    'How do you know them, and for how long?',
    'What was their role, and what were they responsible for?',
    'What did they do well?',
    'Where would they need support from us?',
    'Would you work with them again?',
    'Is there anything else we should know?',
  ],
} as const;

/** Two people a candidate named, and what each wrote, in the order of the questions above. */
const REFEREES = [
  {
    name: 'Bronwen Tallis',
    email: 'bronwen.tallis@example.org',
    capacity: 'Their manager at their last job',
    answers: [
      'I managed them for just over three years, until they left in the spring.',
      'They ran the front desk and looked after a rota of six. By the end they trained everyone who joined.',
      'They notice when someone is about to walk away without asking for what they came for. Complaints about the desk halved while they had it.',
      'They take on too much and say so late. A regular catch-up in the first months would help.',
      'Yes, without a second thought.',
      '',
    ],
  },
  {
    name: 'Desmond Achterberg',
    email: 'd.achterberg@example.org',
    capacity: 'Chair of a group they volunteer for',
    answers: [
      'They have volunteered with our residents’ group for about four years.',
      'They keep the bookings and the petty cash, and chair when I am away.',
      'The books are right every month, and new volunteers stay because of them.',
      'They have not managed a large budget with us, so I cannot speak to that.',
      'Yes.',
      'They asked me before giving my name, which is like them.',
    ],
  },
] as const;

const SCORE_WORDS = [
  'No evidence',
  'Little evidence',
  'Some evidence',
  'Good evidence',
  'Strong evidence',
];

/** Months a record is kept once an application ends, for someone not hired. */
const KEEP_MONTHS = 6;

interface CriterionRow {
  readonly name: string;
  readonly guidance?: string;
  readonly essential?: boolean;
  readonly weight?: number;
  readonly sift?: boolean;
  /** What to ask at interview, and what a good answer has in it. */
  readonly ask?: readonly [words: string, listenFor: string];
}

/** Every day is counted from seeding, and is negative in the past. */
interface VacancyRow {
  readonly title: string;
  readonly reference: string;
  readonly summary: string;
  readonly description: string;
  readonly place: string;
  readonly hours: string;
  readonly contract: (typeof LISTS.contract)[number];
  readonly pay?: readonly [from: number, to: number, per?: 'year' | 'hour', note?: string];
  readonly posts?: number;
  readonly businessCase: string;
  readonly status: 'draft' | 'asked' | 'open' | 'closed' | 'cancelled';
  readonly written: number;
  readonly opened?: number;
  readonly closes?: number;
  /** The day it was closed or called off. */
  readonly closed?: number;
  readonly sifted?: number;
  readonly interviews?: number;
  readonly offered?: number;
  readonly finished?: number;
  readonly criteria: readonly CriterionRow[];
  readonly panel?: readonly ('callum' | 'grace' | 'dev' | 'maeve')[];
  readonly wants?: readonly (typeof LISTS.document)[number][];
  /** How many referees each candidate is asked to name. */
  readonly referees?: number;
  /** How many are at each stage, in the order they applied. */
  readonly candidates?: Readonly<Partial<Record<StageKey, number>>>;
  readonly form?: boolean;
}

const TEAMWORK: CriterionRow = {
  name: 'Works well with colleagues and with the groups we fund',
  ask: [
    'Tell us about a time you had to give someone news they did not want.',
    'Kindness and clarity together. What they would do differently.',
  ],
};

const VACANCIES = {
  officer: {
    title: 'Community grants officer',
    reference: 'HCF-31',
    summary:
      'Be the person small groups talk to, from their first question to the end of their grant.',
    description:
      'You would look after about forty grants at a time, most of them under £10,000 and most of them to groups with nobody on the payroll.\n\nSome days you will be in a village hall talking someone through a budget. On others you will be reading applications, chasing a late report or writing up what a panel decided.\n\nWe care more about how you treat people than about where you have worked. If you have run a community group, a shop or a busy front desk, a lot of this job will feel familiar.',
    place: 'Harbour Street, Hollinsea, and out visiting groups most weeks',
    hours: '35 hours a week, with two days at home if you like',
    contract: 'Permanent',
    pay: [2_800_000, 3_150_000, 'year', 'Plus 9% pension'],
    businessCase:
      'We made a third more awards this year with the same two officers. Reports are now read three weeks late on average.',
    status: 'closed',
    written: -46,
    opened: -34,
    closes: -4,
    closed: -4,
    criteria: [
      {
        name: 'Explains things clearly to people who are new to them',
        guidance: 'Look for a real example and what the other person could then do.',
        weight: 3,
      },
      {
        name: 'Makes fair judgements from incomplete information',
        guidance: 'What did they weigh up, and did they say what they did not know?',
        weight: 2,
      },
      { name: 'Keeps many pieces of work moving at once', weight: 2 },
      { name: 'Knows what running a small community group is like', essential: false },
    ],
    panel: ['grace', 'dev', 'callum'],
    referees: 2,
    candidates: { sift: 15, withdrawn: 1 },
    form: true,
  },
  digital: {
    title: 'Digital inclusion project worker',
    reference: 'HCF-30',
    summary: 'Run our drop-ins with the volunteers who make them what they are.',
    description:
      'You would open up two drop-ins a week, look after a rota of about twenty volunteers, and keep the borrowed tablets working.\n\nThis is a two-year post, paid for by the Digital Inclusion Fund.',
    place: 'Kettlewick Library and Ropewalk Yard',
    hours: '28 hours a week, including one evening',
    contract: 'Fixed term',
    pay: [2_450_000, 2_600_000, 'year', 'For full-time hours'],
    businessCase:
      'Agreed as part of the Digital Inclusion Fund. The drop-ins cannot grow without it.',
    status: 'closed',
    written: -76,
    opened: -62,
    closes: -27,
    closed: -27,
    sifted: -12,
    interviews: 5,
    criteria: [
      {
        name: 'Patient with people who are anxious about technology',
        weight: 3,
        ask: [
          'Someone at a drop-in says they are too old for this and gets up to leave. What do you do?',
          'Goes at their pace. Finds out what they came for.',
        ],
      },
      {
        name: 'Has organised volunteers or a rota',
        weight: 2,
        ask: [
          'It is ten minutes before a session and two volunteers have rung in sick. Talk us through it.',
          'Safety first, then who can be seen and who can wait.',
        ],
      },
      TEAMWORK,
      { name: 'Comfortable fixing everyday problems on a phone or tablet', essential: false },
    ],
    panel: ['callum', 'grace', 'maeve'],
    referees: 2,
    candidates: { interview: 5, not_shortlisted: 13, withdrawn: 1 },
  },
  admin: {
    title: 'Grants administrator (parental leave cover)',
    reference: 'HCF-29',
    summary: 'Keep our records straight and our payments on time for nine months.',
    description:
      'You would set up new grants, check bank details, prepare the fortnightly payment run and answer the grants inbox.',
    place: 'Harbour Street, Hollinsea',
    hours: '35 hours a week',
    contract: 'Fixed term',
    pay: [2_300_000, 2_450_000],
    businessCase: 'Cover from January. Without it the payment run has nobody to prepare it.',
    status: 'closed',
    written: -91,
    opened: -84,
    closes: -56,
    closed: -56,
    sifted: -48,
    interviews: -33,
    offered: -3,
    criteria: [
      {
        name: 'Careful with detail when it is busy',
        weight: 3,
        ask: [
          'Tell us about a mistake you caught, and how.',
          'A habit, not luck. What it would have cost.',
        ],
      },
      {
        name: 'Has kept financial or official records',
        weight: 2,
        ask: [
          'What would you check before paying a group for the first time?',
          'Whose account it is.',
        ],
      },
      TEAMWORK,
    ],
    panel: ['callum', 'maeve'],
    candidates: { offer: 1, interview: 1, not_appointed: 2, not_shortlisted: 9 },
  },
  finance: {
    title: 'Finance assistant',
    reference: 'HCF-32',
    summary: 'Two days a week keeping invoices, expenses and the bank in step.',
    description:
      'You would pay invoices, check volunteers’ expenses and match the bank every week. Our finance manager is patient, and will teach you our system.\n\nThe days are up to you, and so are the hours, within reason.',
    place: 'Harbour Street, Hollinsea',
    hours: '14 hours a week',
    contract: 'Permanent',
    pay: [1_280, 1_350, 'hour'],
    businessCase:
      'Replaces the agency cover we have paid for since the summer, at about half the cost.',
    status: 'open',
    written: -21,
    opened: -13,
    closes: 16,
    criteria: [
      { name: 'Has handled money or records for someone else', weight: 2 },
      { name: 'Accurate, and asks when something looks odd', weight: 3 },
      { name: 'Knows a bookkeeping package', essential: false },
    ],
    panel: ['callum', 'dev'],
    wants: ['CV'],
    referees: 2,
    candidates: { sift: 6 },
  },
  youth: {
    title: 'Youth panel facilitator',
    reference: 'HCF-33',
    summary:
      'Help young people decide where £40,000 goes. Two posts, about one evening a fortnight.',
    description:
      'Our youth panel is twelve people aged 14 to 19 who make real decisions about real money. You would plan the evenings, make sure the quiet ones are heard, and get everyone home.\n\nWe will ask for an enhanced criminal record check before you start, and pay for it.',
    place: 'Ropewalk Yard, Hollinsea',
    hours: 'Three hours an evening, about 24 evenings a year',
    contract: 'Sessional',
    pay: [1_850, 1_850, 'hour'],
    posts: 2,
    businessCase: 'The youth panel is in the strategy and starts in spring.',
    status: 'open',
    written: -16,
    opened: -6,
    criteria: [
      { name: 'Has worked with teenagers in groups', weight: 3 },
      { name: 'Knows how to keep young people safe', weight: 3 },
      { name: 'Can plan a session and then change the plan', weight: 1 },
    ],
    panel: ['callum', 'grace'],
    wants: ['CV'],
    candidates: { sift: 3 },
  },
  comms: {
    title: 'Communications and events officer',
    reference: 'HCF-34',
    summary: 'Tell the stories of the groups we fund, and run our community days.',
    description: 'You would look after our website, a monthly newsletter and four events a year.',
    place: 'Harbour Street, Hollinsea',
    hours: '21 hours a week',
    contract: 'Permanent',
    pay: [2_700_000, 2_900_000, 'year', 'For full-time hours'],
    businessCase:
      'Two of last year’s funds closed with fewer applications than awards we could make, because people had not heard of them. The first year is covered by underspend; after that it needs £19,000 a year in the budget.',
    status: 'asked',
    written: -5,
    criteria: [
      { name: 'Writes plainly and quickly', weight: 3 },
      { name: 'Has run an event for the public', weight: 2 },
    ],
    panel: ['callum', 'maeve'],
  },
  data: {
    title: 'Data and learning officer',
    reference: '',
    summary: '',
    description: '',
    place: '',
    hours: '',
    contract: 'Permanent',
    businessCase: '',
    status: 'draft',
    written: -2,
    criteria: [],
  },
  programme: {
    title: 'Programme officer',
    reference: 'HCF-27',
    summary: 'Run the Neighbourhood Fund from opening day to the last report.',
    description:
      'You would plan each round, brief the panel and look after the awards that follow.',
    place: 'Harbour Street, Hollinsea',
    hours: '35 hours a week',
    contract: 'Permanent',
    pay: [3_050_000, 3_350_000],
    businessCase: 'Replaces a leaver.',
    status: 'closed',
    written: -190,
    opened: -180,
    closes: -151,
    closed: -151,
    sifted: -143,
    interviews: -131,
    offered: -128,
    finished: -124,
    criteria: [
      { name: 'Has run a programme with a budget and a deadline', weight: 3 },
      TEAMWORK,
      { name: 'Has worked for a funder before', essential: false },
    ],
    panel: ['callum', 'maeve'],
    candidates: { hired: 1, not_appointed: 3, not_shortlisted: 14, withdrawn: 2 },
  },
  reception: {
    title: 'Office and welcome manager',
    reference: 'HCF-25',
    summary: 'Run the front desk, the building and everything that makes the office work.',
    description: 'You would be the first person most visitors meet.',
    place: 'Harbour Street, Hollinsea',
    hours: '30 hours a week',
    contract: 'Permanent',
    pay: [2_350_000, 2_500_000],
    businessCase: 'Replaces a leaver.',
    status: 'closed',
    written: -340,
    opened: -330,
    closes: -302,
    closed: -302,
    sifted: -294,
    interviews: -281,
    offered: -277,
    finished: -270,
    criteria: [{ name: 'Has run an office or a front desk', weight: 3 }, TEAMWORK],
    panel: ['callum', 'maeve'],
    candidates: { hired: 1, not_appointed: 2, not_shortlisted: 19 },
  },
  evaluation: {
    title: 'Evaluation lead',
    reference: 'HCF-26',
    summary: 'Find out what difference our funding makes.',
    description: 'You would design how we learn from the groups we fund.',
    place: 'Harbour Street, Hollinsea',
    hours: '21 hours a week',
    contract: 'Fixed term',
    pay: [3_400_000, 3_700_000, 'year', 'For full-time hours'],
    businessCase: 'Asked for by trustees.',
    status: 'cancelled',
    written: -260,
    opened: -250,
    closes: -221,
    closed: -230,
    criteria: [{ name: 'Has led an evaluation others acted on', weight: 3 }],
    panel: ['callum', 'maeve'],
    candidates: { not_shortlisted: 4 },
  },
} as const satisfies Readonly<Record<string, VacancyRow>>;

type VacancyKey = keyof typeof VACANCIES;

/** Written for this repository, and with nothing in them that says who wrote them. */
const MESSAGES = [
  'I have spent six years on the front desk of a busy surgery, where most of the job is explaining something complicated to someone who is worried. I keep a list of what is outstanding and nobody leaves without knowing what happens next.',
  'I ran our village hall committee for four years. We had no staff, so I did the bookings, the grant reports and the boiler. I know what it is like to be on the other end of a form.',
  'My last job was in a warehouse, planning thirty deliveries a day. When something slipped I rang people before they rang me. I would like to use that somewhere it matters more.',
  'I have been a teaching assistant for eight years. I am used to finding a third way to say something when the first two have not worked.',
  'I look after the books for two small charities in the evenings, and have worked in a building society during the day since I left college.',
  'I took five years out to look after my dad, and before that I managed a team of six in a contact centre. I learned the new system in a fortnight and ended up training the others.',
  'I organise a weekly running group of about forty people, with a rota of leaders. The rota is the hard part, and I like it.',
  'I have worked for the council’s housing team since 2019. I decide who is seen first each morning, often with half the facts, and I write down why.',
] as const;

const COMMENTS = [
  'A clear example with a result at the end of it.',
  'Good on the people side. Less to go on for the deadlines.',
  'Says what they would do rather than what they have done.',
  'The strongest answer I have read on this one.',
  'Honest about what they do not know yet, which I liked.',
  'Short, but every line answers the question.',
] as const;

/** The form for the job being shortlisted. Where someone works now is hidden while it is. */
export const officerForm = {
  sections: [
    {
      id: 's_examples',
      title: 'Your examples',
      fields: [
        {
          id: 'f_explain',
          type: 'long_text',
          label: 'Tell us about a time you explained something complicated to someone new to it',
          hint: 'What did you do, and what could they do afterwards? Paid work, volunteering and home life all count.',
          required: true,
          classification: 'personal',
          maxCharacters: 2000,
        },
        {
          id: 'f_judge',
          type: 'long_text',
          label: 'Tell us about a decision you made without all the facts',
          required: true,
          classification: 'personal',
          maxCharacters: 2000,
        },
        {
          id: 'f_travel',
          type: 'yes_no',
          label: 'Can you get to groups around Hollinsea in the working day?',
          hint: 'By any means. We pay for travel, and for taxis where there is no bus.',
          required: true,
          classification: 'internal',
        },
      ],
    },
    {
      id: 's_now',
      title: 'What you do now',
      fields: [
        {
          id: 'f_now',
          type: 'short_text',
          label: 'Where do you work now, if you do?',
          hint: 'The people shortlisting do not see this.',
          required: false,
          classification: 'personal',
          maxCharacters: 200,
        },
      ],
    },
  ],
};

const DECISIONS = [
  'Two families needed the same flat on the same morning. I rang both, asked what would happen tonight if the answer was no, and went with the one that had nowhere. I wrote down why, and what I would have wanted to know.',
  'A supplier said a delivery was safe to use and one of the seals was broken. I sent it back and we ran short for a day. It turned out to be fine, and I would do the same again.',
  'We had to pick a date for the summer fair before we knew about the road closure. I picked the one we could move at least cost, and told everyone it might.',
  'Someone rang to say a colleague had been taken ill. I did not know how bad it was. I sent the taxi first and asked questions second.',
] as const;

const WORK_NOW = ['A surgery in Coldwell', 'Not working at the moment', 'The council', ''] as const;

/** Answers to the form above, the same for the same candidate every time. */
export const officerAnswers = (index: number): Readonly<Record<string, unknown>> => ({
  f_explain: MESSAGES[index % MESSAGES.length],
  f_judge: DECISIONS[index % DECISIONS.length],
  f_travel: index % 7 !== 4,
  ...(WORK_NOW[index % WORK_NOW.length] === '' ? {} : { f_now: WORK_NOW[index % WORK_NOW.length] }),
});

const at = (day: string, time: string): Date => {
  const instant = instantAt(ZONE, `${day}T${time}`);
  if (instant === null) throw new Error(`${day} ${time} is not a time in ${ZONE}.`);
  return instant;
};

/** Midday on a day, for a row someone made that day, and never later than now. */
const noon = (day: string) => new Date(Math.min(at(day, '12:00').getTime(), Date.now()));

/** Someone's answer to one equality question. Most answer, and a few would rather not say. */
function monitoringAnswer(question: Question, turn: number): string | null {
  if (!('options' in question)) return null;
  const choices = question.options;
  // The earlier options are the commoner ones, so the totals do not come out level.
  const place = Math.floor(((turn * 37) % 100) ** 2 / (10_000 / choices.length));
  return choices[Math.min(place, choices.length - 1)]?.value ?? null;
}

/** The names the pattern gives candidates, none of them a volunteer's. */
const nameAt = (index: number): readonly [string, string] => [
  givenNames[(index * 13 + 8) % givenNames.length] ?? 'Sam',
  familyNames[(index * 17 + 2) % familyNames.length] ?? 'Marsh',
];

export async function writeRecruitment(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const today = todayIn(ZONE);
  const day = (offset: number) => addDays(today, offset);
  /** Everyone who has applied for a job so far, by their address. */
  const applicants = new Map<string, string>();

  const panelists = {
    callum: staffMember(writer, ['Callum', 'Armstrong']),
    grace: staffMember(writer, ['Grace', 'Milburn']),
    dev: staffMember(writer, ['Dev', 'Ramsay']),
    maeve: staffMember(writer, ['Maeve', 'Robson']),
  };
  const lead = panelists.callum;
  const admin = panelists.maeve;

  const made = (offset: number, by = lead) => ({
    created_at: noon(day(offset)),
    created_by: by,
    updated_at: noon(day(offset)),
    updated_by: by,
  });
  const once = (offset: number, by = lead) => ({
    created_at: noon(day(offset)),
    created_by: by,
  });

  // The programme manager recruits too, as happens in a small team.
  await client.query(
    'UPDATE app.membership SET roles = array_append(roles, $2) WHERE id = $1 AND NOT $2 = ANY (roles)',
    [lead, 'recruiter'],
  );

  await backdated(
    client,
    [
      ...[
        'setting',
        'stage',
        'list_item',
        'vacancy',
        'panel_member',
        'criterion',
        'question',
        'candidate',
        'sheet',
        'score',
        'slot',
        'offer',
        'offer_check',
        'reference',
        'reference_answer',
      ].flatMap((table) => [
        [`people.${table}`, 'set_created_at'] as const,
        [`people.${table}`, 'set_updated_at'] as const,
      ]),
      ['people.wanted_document', 'set_created_at'],
      ['people.named_referee', 'set_created_at'],
      ['people.stage_move', 'set_created_at'],
      ['people.stage_move', 'keep_cleared'],
      ['people.score', 'keep_sent_score'],
      ['people.reference_answer', 'keep_reference_answer'],
      ['forms.response', 'keep_response'],
      ['app.workflow_definition', 'set_created_at'],
      ['app.workflow_definition', 'check_workflow_definition'],
      ['app.workflow_definition_version', 'set_created_at'],
      ['app.workflow_definition_version', 'check_workflow_definition_version'],
      ['app.approval_request', 'check_approval_request'],
      ['app.approval_decision', 'check_approval_decision'],
    ],
    async () => {
      const began = -360;
      await insert('people.setting', {
        tenant_id: tenantId,
        intro:
          'We are a team of eleven in an old net loft by the harbour. We shortlist without names, we tell everyone where they stand, and we would rather hear what you have done than where you did it.',
        needs_approval: true,
        blind: true,
        scorers_needed: 2,
        score_words: SCORE_WORDS,
        keep_months: KEEP_MONTHS,
        keep_hired_months: 12,
        emails_candidates: true,
        monitoring_questions: [...monitoringQuestions.keys()],
        ...made(began, admin),
      });
      const stages = new Map<StageKey, string>();
      for (const [position, [key, name, kind, words]] of STAGES.entries()) {
        const id = await insert('people.stage', {
          tenant_id: tenantId,
          name,
          kind,
          portal_words: words,
          position,
          ...made(began, admin),
        });
        stages.set(key, id);
      }
      const items = new Map<string, string>();
      for (const [list, names] of Object.entries(LISTS)) {
        for (const [position, name] of names.entries()) {
          const id = await insert('people.list_item', {
            tenant_id: tenantId,
            list,
            name,
            position,
            ...made(began, admin),
          });
          items.set(name, id);
        }
      }
      const known = <K>(ids: ReadonlyMap<K, string>, key: K): string => {
        const id = ids.get(key);
        if (id === undefined) throw new Error(`The demo's recruitment has no ${String(key)}.`);
        return id;
      };

      const form = await writeForm();
      const workflowId = await writeWorkflow();
      let person = 0;
      for (const key of Object.keys(VACANCIES) as VacancyKey[]) {
        await writeVacancy(key, VACANCIES[key]);
      }
      // A decision is checked at the end of the transaction, which would stop
      // the triggers being put back: check it now.
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      await client.query('SET CONSTRAINTS ALL DEFERRED');

      async function writeForm() {
        const formId = await insert('forms.form', {
          tenant_id: tenantId,
          kind: 'interest',
          title: 'Apply to be a community grants officer',
          description:
            'Two examples and two quick questions. Most people take about forty minutes.',
          respondents: 'signed_in',
          opens_at: noon(day(-40)),
          retention_months: KEEP_MONTHS,
          confirmation_message: 'Thank you. We have your answers.',
          ...made(-40),
        });
        const parsed = parseDefinition(officerForm);
        if (!parsed.success)
          throw new Error('The demo’s job application form is not a valid form.');
        const configId = await insert('app.config_version', {
          tenant_id: tenantId,
          entity_type: 'forms.form',
          entity_id: formId,
          version: 1,
          author_id: lead,
          diff: '{}',
        });
        const versionId = await insert('forms.form_version', {
          tenant_id: tenantId,
          form_id: formId,
          version: 1,
          status: 'published',
          definition: JSON.stringify(parsed.data),
          published_by: lead,
          config_version_id: configId,
          created_by: lead,
          updated_by: lead,
        });
        return { formId, versionId };
      }

      async function writeWorkflow() {
        const stored = { created_at: noon(day(began)), created_by: admin };
        const definitionId = await insert('app.workflow_definition', {
          tenant_id: tenantId,
          key: shippedVacancyWorkflow.key,
          ...stored,
        });
        return insert('app.workflow_definition_version', {
          tenant_id: tenantId,
          definition_id: definitionId,
          version: 1,
          document: JSON.stringify(shippedVacancyWorkflow),
          ...stored,
        });
      }

      /** Approval to recruit: asked for by the lead, and given by the administrator. */
      async function approval(asked: number, given: number | null) {
        const requested = noon(day(asked));
        const decided = given === null ? null : noon(day(given));
        const retain = decided === null ? null : new Date(decided.getTime() + 2_555 * DAY);
        const requestId = await insert('app.approval_request', {
          tenant_id: tenantId,
          definition_version_id: workflowId,
          definition_key: shippedVacancyWorkflow.key,
          step_id: 'approve_vacancy',
          required_approvals: 1,
          status: decided === null ? 'pending' : 'approved',
          requested_by: lead,
          requested_at: requested,
          closed_by: decided === null ? null : admin,
          closed_at: decided,
          updated_at: decided ?? requested,
          retain_until: retain,
        });
        if (decided !== null) {
          await insert('app.approval_decision', {
            tenant_id: tenantId,
            request_id: requestId,
            decided_by: admin,
            outcome: 'approve',
            decided_at: decided,
            retain_until: retain,
          });
        }
        return requestId;
      }

      async function writeVacancy(key: VacancyKey, row: VacancyRow) {
        const settled = row.closed ?? row.opened ?? row.written;
        const vacancyId = await insert('people.vacancy', {
          tenant_id: tenantId,
          title: row.title,
          reference: row.reference,
          summary: row.summary,
          description: row.description,
          place: row.place,
          hours: row.hours,
          contract_id: known(items, row.contract),
          salary_from_minor: row.pay?.[0] ?? null,
          salary_to_minor: row.pay?.[1] ?? null,
          currency: row.pay === undefined ? null : 'GBP',
          salary_per: row.pay?.[2] ?? 'year',
          salary_note: row.pay?.[3] ?? '',
          posts: row.posts ?? 1,
          business_case: row.businessCase,
          closes_at: row.closes === undefined ? null : at(day(row.closes), '17:00'),
          form_id: row.form === true ? form.formId : null,
          hidden_fields: row.form === true ? ['f_now'] : [],
          blind: true,
          scorers_needed: 2,
          referees_wanted: row.referees ?? 0,
          score_words: SCORE_WORDS,
          lead_membership_id: lead,
          status: row.status,
          approval_request_id:
            row.status === 'draft'
              ? null
              : await approval(row.written + 1, row.status === 'asked' ? null : row.written + 3),
          opened_at: row.opened === undefined ? null : noon(day(row.opened)),
          closed_at:
            row.closed === undefined
              ? null
              : row.closed === row.closes
                ? at(day(row.closed), '17:00')
                : noon(day(row.closed)),
          sift_finished_at: row.sifted === undefined ? null : noon(day(row.sifted)),
          ...made(row.written),
          updated_at: noon(day(settled)),
        });
        const criteria: { id: string; row: CriterionRow }[] = [];
        for (const [position, criterion] of row.criteria.entries()) {
          const id = await insert('people.criterion', {
            tenant_id: tenantId,
            vacancy_id: vacancyId,
            name: criterion.name,
            guidance: criterion.guidance ?? '',
            essential: criterion.essential ?? true,
            at_sift: criterion.sift ?? true,
            at_interview: true,
            weight: criterion.weight ?? 1,
            position,
            ...made(row.written),
          });
          criteria.push({ id, row: criterion });
          if (criterion.ask === undefined) continue;
          await insert('people.question', {
            tenant_id: tenantId,
            vacancy_id: vacancyId,
            criterion_id: id,
            words: criterion.ask[0],
            listen_for: criterion.ask[1],
            position,
            ...made(row.written),
          });
        }
        const panel: string[] = [];
        for (const who of row.panel ?? []) {
          panel.push(
            await insert('people.panel_member', {
              tenant_id: tenantId,
              vacancy_id: vacancyId,
              membership_id: panelists[who],
              ...made(row.written),
            }),
          );
        }
        for (const name of row.wants ?? []) {
          await insert('people.wanted_document', {
            tenant_id: tenantId,
            vacancy_id: vacancyId,
            item_id: known(items, name),
            required: false,
            ...once(row.written),
          });
        }
        await writeCandidates(key, row, vacancyId, criteria, panel);
      }

      async function writeCandidates(
        key: VacancyKey,
        row: VacancyRow,
        vacancyId: string,
        criteria: readonly { readonly id: string; readonly row: CriterionRow }[],
        panel: readonly string[],
      ) {
        const { opened } = row;
        if (opened === undefined || row.candidates === undefined) return;
        const where = Object.entries(row.candidates).flatMap(([stage, count]) =>
          Array.from({ length: count }, () => stage as StageKey),
        );
        const span = (row.closed ?? 0) - opened;
        const seen: string[] = [];
        for (let number = 1; number <= where.length; number += 1) {
          // They applied in an order of their own, not stage by stage.
          const marks = number === 2 && (key === 'officer' || key === 'digital');
          const stage = marks
            ? key === 'digital'
              ? 'interview'
              : 'sift'
            : (where[(number * 7) % where.length] ?? 'sift');
          person += 1;
          const turn = person;
          // More come in the last days than the first.
          const applied = opened + Math.floor(span * Math.sqrt((number - 0.5) / where.length));
          const ended = endOf(row, stage, applied);
          const cleared = stage !== 'hired' && ended !== null && ended < -KEEP_MONTHS * 30.5;
          const personId = cleared ? null : await whoIs(turn, marks);
          const formed = row.form === true && !cleared;
          const responseId = formed ? await answered(personId, number, applied) : null;
          const candidateId = await insert('people.candidate', {
            tenant_id: tenantId,
            vacancy_id: vacancyId,
            number,
            person_id: personId,
            source: number % 8 === 5 ? 'staff' : 'portal',
            heard_id: known(items, LISTS.heard[(turn * 5) % LISTS.heard.length] ?? 'Our website'),
            response_id: responseId,
            message: cleared || formed ? '' : MESSAGES[turn % MESSAGES.length],
            note: '',
            stage_id: known(stages, stage),
            applied_at: noon(day(applied)),
            ended_at: ended === null ? null : noon(day(ended)),
            cleared_at: cleared ? noon(day(Math.min(ended + KEEP_MONTHS * 31, -1))) : null,
            ...made(applied),
          });
          await writeMoves(row, candidateId, stage, {
            applied,
            ended,
            cleared,
            turn,
          });
          if (cleared) continue;
          await writeScores(row, candidateId, stage, number, criteria, panel);
          // Mark has still to be asked, so that a visitor can see the questions.
          if (!marks) await writeAnswers(vacancyId, candidateId, turn, applied, stage);
          if (['interview', 'offer', 'hired', 'not_appointed'].includes(stage))
            seen.push(candidateId);
          // Some have named their referees and some have still to.
          if (row.referees !== undefined && !marks && turn % 3 !== 0) {
            for (const { name, email, capacity } of REFEREES.slice(0, row.referees)) {
              await insert('people.named_referee', {
                tenant_id: tenantId,
                candidate_id: candidateId,
                name,
                email,
                capacity,
                ask_first: turn % 2 === 0,
                created_at: noon(day(applied)),
                created_by: made(applied).created_by,
              });
            }
          }
          if (stage === 'offer' || stage === 'hired') {
            await writeOffer(row, candidateId, stage);
            await writeReferences(row.offered ?? 0, candidateId, stage);
          }
        }
        await writeSlots(key, row, vacancyId, seen);
      }

      function endOf(row: VacancyRow, stage: StageKey, applied: number): number | null {
        switch (stage) {
          case 'sift':
          case 'interview':
          case 'offer':
            return null;
          case 'hired':
            return row.finished ?? 0;
          case 'not_shortlisted':
            return (row.sifted ?? row.closed ?? 0) + 1;
          case 'not_appointed':
            return (row.interviews ?? 0) + 3;
          case 'withdrawn':
            return Math.min(applied + 5, -1);
        }
      }

      async function whoIs(turn: number, marks: boolean): Promise<string> {
        if (marks) {
          const { rows } = await client.query<{ id: string }>(
            'SELECT id FROM party.person WHERE tenant_id = $1 AND email = $2',
            [tenantId, personEmail(tenant, 'applicants', ['Mark', 'Hedley'])],
          );
          if (rows[0] !== undefined) return rows[0].id;
        }
        const name = nameAt(turn);
        const email = personEmail(tenant, 'jobs', name);
        // A name the pattern gives twice is one person who applied for two jobs,
        // never two records of them with the one address.
        const applicant = applicants.get(email) ?? (await addPerson(writer, name, email));
        applicants.set(email, applicant);
        return applicant;
      }

      async function answered(personId: string | null, number: number, applied: number) {
        const when = noon(day(applied));
        return insert('forms.response', {
          tenant_id: tenantId,
          form_id: form.formId,
          form_version_id: form.versionId,
          route: 'signed_in',
          respondent_person_id: personId,
          status: 'submitted',
          answers: JSON.stringify(officerAnswers(number)),
          submitted_at: when,
          retain_until: new Date(when.getTime() + 183 * DAY),
          created_at: when,
          created_by: lead,
          updated_at: when,
          updated_by: lead,
        });
      }

      /** The way everyone gets where they are: one stage at a time, with why. */
      async function writeMoves(
        row: VacancyRow,
        candidateId: string,
        stage: StageKey,
        how: Readonly<{ applied: number; ended: number | null; cleared: boolean; turn: number }>,
      ) {
        const way: (readonly [StageKey, number])[] = [['sift', how.applied]];
        const sifted = row.sifted ?? 0;
        if (['interview', 'offer', 'hired', 'not_appointed'].includes(stage)) {
          way.push(['interview', sifted]);
        }
        if (stage === 'offer' || stage === 'hired') way.push(['offer', row.offered ?? 0]);
        if (how.ended !== null) way.push([stage, how.ended]);
        const reasons: Partial<Record<StageKey, string>> = {
          not_shortlisted:
            row.status === 'cancelled'
              ? 'The post was not filled'
              : (LISTS.reason[how.turn % 2] ?? 'Did not show the essential criteria'),
          not_appointed: 'Others showed the criteria more strongly',
        };
        for (const [place, [to, on]] of way.entries()) {
          const from = way[place - 1];
          const reason = reasons[to];
          await insert('people.stage_move', {
            tenant_id: tenantId,
            candidate_id: candidateId,
            from_stage_id: from === undefined ? null : known(stages, from[0]),
            to_stage_id: known(stages, to),
            reason_id: reason === undefined ? null : known(items, reason),
            note:
              !how.cleared && to === 'not_appointed'
                ? 'Would be very good somewhere we could give them more support. Offered feedback.'
                : '',
            ...once(Math.min(on, 0)),
          });
        }
      }

      /** What the panel gave. The job being shortlisted is half done. */
      async function writeScores(
        row: VacancyRow,
        candidateId: string,
        stage: StageKey,
        number: number,
        criteria: readonly { readonly id: string; readonly row: CriterionRow }[],
        panel: readonly string[],
      ) {
        if (row.closed === undefined || row.status === 'cancelled' || stage === 'withdrawn') return;
        const good = !['sift', 'not_shortlisted'].includes(stage);
        const steps: (readonly ['sift' | 'interview', number])[] = [['sift', row.sifted ?? -1]];
        if (good && (row.interviews ?? 1) < 0) steps.push(['interview', row.interviews ?? 0]);
        for (const [step, on] of steps) {
          const scorers = step === 'sift' ? panel.slice(0, 2) : panel;
          for (const [place, memberId] of scorers.entries()) {
            // Shortlisting in hand: the first scorer is most of the way through, the second a third.
            const going = row.sifted === undefined;
            if (going && number > (place === 0 ? 11 : 5)) continue;
            const by = row.panel?.[place] ?? 'callum';
            const when = Math.min(on - 1, -1);
            const unsent = going && place === 0 && number === 11;
            const sheetId = await insert('people.sheet', {
              tenant_id: tenantId,
              candidate_id: candidateId,
              panel_member_id: memberId,
              step,
              comment: unsent ? '' : COMMENTS[(number + place * 2) % COMMENTS.length],
              submitted_at: unsent ? null : noon(day(when)),
              ...made(when, panelists[by]),
            });
            for (const [index, criterion] of criteria.entries()) {
              if (step === 'sift' && criterion.row.sift === false) continue;
              if (unsent && index > 1) continue;
              const level = stage === 'hired' || stage === 'offer' ? 3 : good ? 2 : 1;
              const score = Math.min(4, level + ((number * 3 + index * 5 + place * 2) % 3));
              await insert('people.score', {
                tenant_id: tenantId,
                sheet_id: sheetId,
                criterion_id: criterion.id,
                score: going ? (number * 3 + index * 2 + place) % 5 : score,
                note: '',
                created_at: noon(day(when)),
                updated_at: noon(day(when)),
              });
            }
          }
        }
      }

      async function writeAnswers(
        vacancyId: string,
        candidateId: string,
        turn: number,
        applied: number,
        stage: StageKey,
      ) {
        // About three in four answer, and nobody the foundation added by hand is asked.
        if (turn % 4 === 1 || stage === 'withdrawn') return;
        const answers = Object.fromEntries(
          [...monitoringQuestions.values()].flatMap((question, index) => {
            const answer = monitoringAnswer(question, turn + index * 11);
            return answer === null ? [] : [[question.id, answer]];
          }),
        );
        await insert('people.monitoring_response', {
          tenant_id: tenantId,
          vacancy_id: vacancyId,
          candidate_id: candidateId,
          questions: [...monitoringQuestions.keys()],
          answers: JSON.stringify(answers),
          privacy_notice_version: PRIVACY_NOTICE_VERSION,
          consent_given_at: noon(day(applied)),
        });
      }

      async function writeOffer(row: VacancyRow, candidateId: string, stage: 'offer' | 'hired') {
        const offered = row.offered ?? 0;
        const taken = stage === 'hired';
        await insert('people.offer', {
          tenant_id: tenantId,
          candidate_id: candidateId,
          status: taken ? 'accepted' : 'made',
          salary_minor: row.pay?.[1] ?? null,
          currency: row.pay === undefined ? null : 'GBP',
          salary_per: row.pay?.[2] ?? 'year',
          starts_on: day(offered + 38),
          reply_by: day(offered + 10),
          terms:
            'Subject to two references and seeing your right to work. The first three months are a trial for both of us.',
          answered_at: taken ? noon(day(row.finished ?? 0)) : null,
          ...made(offered),
        });
        for (const [index, item] of LISTS.offer_check.entries()) {
          // The criminal record check is not one every job asks for.
          if (index === 2) continue;
          const done = taken || index === 0;
          const on = Math.min(offered + 2, -1);
          await insert('people.offer_check', {
            tenant_id: tenantId,
            candidate_id: candidateId,
            item_id: known(items, item),
            level: '',
            seen_on: done ? day(on) : null,
            seen_by: done ? lead : null,
            ...made(on),
          });
        }
      }

      /** Both references are in for someone hired. For an open offer one is new and one is waited for. */
      async function writeReferences(
        offered: number,
        candidateId: string,
        stage: 'offer' | 'hired',
      ) {
        for (const [index, { answers, ...referee }] of REFEREES.entries()) {
          const given = stage === 'hired' || index === 0;
          const answered = noon(day(Math.min(offered + 2, -1)));
          const reference = await insert('people.reference', {
            tenant_id: tenantId,
            candidate_id: candidateId,
            ...referee,
            status: given ? 'given' : 'asked',
            // The hash of nothing a link could carry, so no link opens it.
            token_hash: given ? null : createHash('sha256').update(candidateId).digest(),
            asked_at: noon(day(offered)),
            expires_at: at(day(offered + 21), '12:00'),
            answered_at: given ? answered : null,
            read_at: stage === 'hired' ? answered : null,
            ...made(offered),
          });
          for (const [position, question] of LISTS.reference.entries()) {
            await insert('people.reference_answer', {
              tenant_id: tenantId,
              reference_id: reference,
              position,
              question,
              answer: given ? answers[position] : '',
              created_at: noon(day(offered)),
              updated_at: given ? answered : noon(day(offered)),
            });
          }
        }
      }

      /** A day of interviews: over and scored, or still to come with times left to choose. */
      async function writeSlots(
        key: VacancyKey,
        row: VacancyRow,
        vacancyId: string,
        candidates: readonly string[],
      ) {
        if (row.interviews === undefined || candidates.length === 0) return;
        const over = row.interviews < 0;
        // Never at a weekend, whichever day the seed runs.
        const weekday = new Date(`${day(row.interviews)}T00:00:00Z`).getUTCDay();
        const on = day(row.interviews + (weekday === 6 ? 2 : weekday === 0 ? 1 : 0));
        const times = ['09:30', '10:30', '11:30', '13:30', '14:30', '15:30', '16:30'];
        const count = over ? candidates.length : times.length;
        for (const [index, time] of times.slice(0, count).entries()) {
          const starts = at(on, time);
          // Two have still to choose, and one of them is Mark, who is first in the list.
          const who = over ? candidates[index] : index < 3 ? candidates[index + 2] : undefined;
          const booked = who === undefined ? null : noon(day(Math.min(row.interviews - 6, -2)));
          await insert('people.slot', {
            tenant_id: tenantId,
            vacancy_id: vacancyId,
            stage_id: known(stages, 'interview'),
            starts_at: starts,
            ends_at: new Date(starts.getTime() + 45 * 60_000),
            place:
              key === 'digital'
                ? 'Ropewalk Yard, first floor. There is a lift, and tea.'
                : 'Harbour Street, the meeting room',
            candidate_id: who ?? null,
            booked_at: booked,
            outcome: over ? 'came' : null,
            ...made(row.sifted ?? row.interviews),
          });
        }
      }
    },
  );
}
