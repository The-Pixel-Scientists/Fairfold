// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bid Manager's demo (#366, ADR 0087), in the charity's own workspace:
// Brantmoor Digital Den, four years of asking for money. Priya Ramsden runs
// it. Connor Brough writes most of the bids, and one of his waits for her to
// sign off. Another is two days late, a report to a funder is overdue, one
// funder has not answered when it said it would, and a fund the Den decided
// to bid for is about to close with nobody writing.
//
// The Den's award from Hollinsea is the same one Hollinsea's workspace shows
// Jordan Heslop. Every other funder is one the Funding Map's demo invents,
// so "Find funders" and a funder's page there lead to one another. No fund,
// bid, funder or answer here is real.
//
// No file is stored, as in workspace.ts.

import { defineWorkflow, workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';

import { addPerson, type PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
/** An approval is kept for seven years. */
const KEPT = 7 * 366;
const at = (days: number) => new Date(Date.now() + days * DAY);
const dateOn = (days: number) => at(days).toISOString().slice(0, 10);

/** Signing a bid off, as modules/finder/src/contracts/workflow.ts ships it. */
export const shippedBidWorkflow = workflowDefinitionSchema.parse(
  defineWorkflow({
    key: 'finder.bid',
    version: 1,
    sensitiveRead: false,
    states: [
      { id: 'put_forward', label: 'Waiting to be signed off' },
      { id: 'signed_off', label: 'Signed off', terminal: true },
    ],
    initial: 'put_forward',
    transitions: [
      {
        from: 'put_forward',
        to: 'signed_off',
        label: 'Sign off bid',
        permission: 'finder.bids.sign_off',
        approval: 'sign_off',
      },
    ],
    approvalSteps: [
      {
        id: 'sign_off',
        label: 'Sign off a bid',
        approveLabel: 'Sign off bid',
        rejectLabel: 'Turn bid back',
        permission: 'finder.bids.sign_off',
        approvers: 1,
        minApprovers: 1,
        movesMoney: false,
      },
    ],
  }),
);

type State = 'preparing' | 'sent' | 'won' | 'lost' | 'dropped';

/** What a new workspace starts with (modules/finder/src/server/defaults.ts). */
export const bidStages: readonly (readonly [name: string, kind: State])[] = [
  ['Planning', 'preparing'],
  ['Writing', 'preparing'],
  ['Checking', 'preparing'],
  ['Sent', 'sent'],
  ['Questions from the funder', 'sent'],
  ['Won', 'won'],
  ['Not successful', 'lost'],
  ['Decided not to send', 'dropped'],
];

export const fitQuestions: readonly (readonly [
  question: string,
  guidance: string,
  weight: number,
  must: boolean,
])[] = [
  [
    'Are we the kind of organisation they fund?',
    'Check our legal form, income and how long we have been running against their rules.',
    3,
    true,
  ],
  ['Do they fund where we work?', '', 3, true],
  [
    'Is the work something we would do anyway?',
    'Money for work we do not want to do is rarely worth having.',
    3,
    false,
  ],
  ['Will it pay a fair share of our running costs?', '', 2, false],
  [
    'Do we have what they ask us to show?',
    'Figures, stories and policies we already hold, not ones we would have to go and find.',
    2,
    false,
  ],
  [
    'Can we write a good bid by the closing date?',
    'Think of who is free, and when it would have to be signed off.',
    2,
    false,
  ],
  ['Could we do the reporting they ask for?', '', 1, false],
];

export const bidChoices: Readonly<Record<string, readonly string[]>> = {
  answer_topic: [
    'About us',
    'The need',
    'What we will do',
    'The difference it makes',
    'Money and running costs',
    'How we keep people safe',
  ],
  result_reason: [
    'Strong fit with their aims',
    'They know our work',
    'More good bids than money',
    'Did not fit their aims',
    'The case was not strong enough',
    'The budget raised questions',
    'We ran out of time',
  ],
  budget_heading: [
    'Staff pay',
    'Volunteers',
    'Rent and running costs',
    'Equipment and materials',
    'Travel',
    'Training',
    'Checking what worked',
  ],
};

interface DemoFunder {
  readonly about: string;
  readonly website?: string;
  readonly owner?: 'priya' | 'connor';
  readonly contact?: readonly [given: string, family: string, role: string];
  readonly archived?: boolean;
}

const funders: Readonly<Record<string, DemoFunder>> = {
  'Hollinsea Community Foundation': {
    about:
      'Our nearest funder, and the one that knows us best. Likes a visit before a decision, and answers emails.',
    website: 'https://hollinsea.example',
    owner: 'priya',
    contact: ['Callum', 'Armstrong', 'Grant manager'],
  },
  'Merrowdale Trust': {
    about:
      'Pays for people, not things. Expects a plan for what happens when the money ends, and says so twice.',
    website: 'https://merrowdale.example',
    owner: 'connor',
    contact: ['Beatrix', 'Fenwick', 'Programme officer'],
  },
  'Fennimere Community Foundation': {
    about: 'Small, quick grants for the North East. A page and a half is plenty.',
    website: 'https://fennimere.example',
    owner: 'connor',
    contact: ['Tomasz', 'Zielinski', 'Grants officer'],
  },
  'Peverdown Youth Fund': {
    about: 'Only funds work with people under 25, and wants them in the room when it is planned.',
    website: 'https://peverdown.example',
    owner: 'priya',
    contact: ['Nkechi', 'Obi', 'Head of grants'],
  },
  'Quillhaven Foundation': {
    about: 'Large grants over several years. Asks for an expression of interest first.',
    website: 'https://quillhaven.example',
    owner: 'priya',
  },
  'Tarnwick Charitable Trust': {
    about:
      'Trustees meet four times a year. No form: a letter of two sides, and last year’s accounts.',
    owner: 'connor',
  },
  'Loomsby Mill Trust': {
    about: 'Family trust. Started in textiles and still likes anything where people make or mend.',
    owner: 'connor',
    contact: ['Harriet', 'Loomsby', 'Trustee'],
  },
  'The Oddfield Bequest': {
    about: 'Mostly Yorkshire, and told us so. Worth another look if we ever work there.',
    archived: true,
  },
};

interface DemoFund {
  readonly funder: string;
  readonly about: string;
  readonly smallest?: number;
  readonly largest?: number;
  readonly opens?: number;
  readonly closes?: number;
  readonly decides?: number;
  readonly archived?: boolean;
  /** One answer to each fit question, in order: y, p, n or ?. */
  readonly fit?: readonly [
    answers: string,
    decision: 'bid' | 'wait' | 'leave',
    days: number,
    note?: string,
  ];
}

const funds: Readonly<Record<string, DemoFund>> = {
  'Digital Inclusion Fund': {
    funder: 'Hollinsea Community Foundation',
    about: 'Devices, connections and confidence for people who are not online.',
    smallest: 1_000,
    largest: 10_000,
    opens: -90,
    closes: -58,
    decides: -30,
    fit: ['yyyyyyy', 'bid', -88],
  },
  'Skills for Tomorrow Fund': {
    funder: 'Hollinsea Community Foundation',
    about: 'Training that leads to work, for people over 16.',
    smallest: 2_000,
    largest: 15_000,
    opens: -40,
    closes: 5,
    decides: 60,
    fit: [
      'yyypyyy',
      'bid',
      -16,
      'Fits the evening classes well. Somebody needs to start, as it closes soon.',
    ],
  },
  'People First programme': {
    funder: 'Merrowdale Trust',
    about:
      'Salaries and running costs for up to two years, for groups with an income under £100,000.',
    smallest: 10_000,
    largest: 40_000,
    opens: -60,
    closes: 9,
    decides: 70,
    fit: ['yyyypyp', 'bid', -41, 'Pays for the two posts we most need.'],
  },
  'Quick grants': {
    funder: 'Fennimere Community Foundation',
    about: 'Up to £3,000 for one thing, decided within six weeks.',
    largest: 3_000,
    fit: ['yyynyyy', 'bid', -30],
  },
  'Making Things Work': {
    funder: 'Peverdown Youth Fund',
    about: 'Practical projects led by people aged 11 to 25.',
    smallest: 5_000,
    largest: 20_000,
    opens: -25,
    closes: 23,
    decides: 95,
    fit: ['yyypy?p', 'bid', -20, 'Ask Nkechi whether retired volunteers can be part of it.'],
  },
  'Stronger Places': {
    funder: 'Quillhaven Foundation',
    about: 'Three to five years of core funding for organisations rooted in one place.',
    smallest: 50_000,
    largest: 250_000,
    opens: 12,
    closes: 58,
    decides: 160,
    fit: ['p?yyppn', 'wait', -9, 'We may be too small. Read the rules again once it opens.'],
  },
  'Mend and Make': {
    funder: 'Loomsby Mill Trust',
    about: 'Repair, reuse and workshops of any kind.',
    smallest: 1_000,
    largest: 12_000,
    opens: -70,
    closes: -14,
    decides: 40,
    fit: ['yyyyyyy', 'bid', -52],
  },
  'Trustees’ grants': {
    funder: 'Tarnwick Charitable Trust',
    about: 'Anything the trustees like the sound of.',
    largest: 15_000,
    fit: ['ypyyyy?', 'bid', -60],
  },
  'Yorkshire Neighbours': {
    funder: 'The Oddfield Bequest',
    about: 'Neighbourhood projects across Yorkshire.',
    largest: 8_000,
    archived: true,
    fit: ['ynyppyy', 'leave', -420, 'They only fund Yorkshire.'],
  },
};

const ANSWERS = { y: 'yes', p: 'partly', n: 'no', '?': 'unsure' } as const;
const WORTH = { yes: 1, partly: 0.5, no: 0, unsure: null } as const;

interface DemoAnswer {
  readonly topic: string;
  readonly review?: number;
  /** Oldest first, with how many days ago each was written. */
  readonly versions: readonly (readonly [days: number, body: string])[];
}

const WHO_WE_ARE =
  'Brantmoor Digital Den gets people online. We collect computers that businesses would throw away, wipe and refurbish them, and pass them on to people who need one. From our shopfront on Pit Row we teach the basics, from sending an email to spotting a scam. We are a small charity with two part-time staff and eighteen volunteers, and most of our refurbishing is done by young people learning alongside retired IT workers.';

const THE_NEED =
  'One household in five in Brantmoor has no computer at home. The library closed two of its five days last year, and the nearest jobcentre is a £7 return bus fare away. People tell us they are filling in benefit forms on a phone with a cracked screen, and that they are embarrassed to ask for help. Last year 340 people came through our door, and we had to turn 61 away because a class was full.';

const RESULTS =
  'We ask everybody the same four questions on their first visit and again after eight weeks. Last year 78 in every 100 said they could now do something online that they could not do before, and 41 people told us they had applied for a job with what they learned. We count devices given out, people taught and hours volunteered every month, and our trustees look at the figures each quarter.';

const SAFE =
  'Every member of staff and every volunteer over 18 who works with children or adults at risk has an enhanced check before they start, and training each year. Two people are named in our safeguarding policy, which our trustees review every twelve months. Nobody works alone with a young volunteer. Every drive is wiped to a recognised standard before anybody opens the machine.';

const AFTER =
  'The workshop pays part of its own way: we sell a third of what we mend at a fair price, and that covers parts and electricity. When a grant ends we keep going at the size our regular income pays for, and we plan each new post so that it can stop or shrink without closing a class.';

const kept: Readonly<Record<string, DemoAnswer>> = {
  'Who we are, in 80 words': {
    topic: 'About us',
    review: 120,
    versions: [
      [
        -900,
        'Brantmoor Digital Den refurbishes donated computers and gives them to people who need one. We are run by volunteers from a shopfront on Pit Row.',
      ],
      [-140, WHO_WE_ARE],
    ],
  },
  'Why people here are offline': {
    topic: 'The need',
    review: -11,
    versions: [[-400, THE_NEED]],
  },
  'How we know it works': {
    topic: 'The difference it makes',
    review: 75,
    versions: [[-210, RESULTS]],
  },
  'How we keep people safe': {
    topic: 'How we keep people safe',
    review: 345,
    versions: [
      [
        -620,
        'Our staff and volunteers are checked and trained, and we have a safeguarding policy.',
      ],
      [-18, SAFE],
    ],
  },
  'What happens when the money ends': {
    topic: 'Money and running costs',
    versions: [[-330, AFTER]],
  },
  'What a refurbished laptop costs us': {
    topic: 'Money and running costs',
    review: 40,
    versions: [
      [
        -95,
        'A laptop costs us £46 to put right: £21 for a new drive and memory, £9 for a charger, and £16 for the electricity, wiping and testing. The same machine new would cost a family about £280.',
      ],
    ],
  },
  'Young volunteers and what they get from it': {
    topic: 'What we will do',
    versions: [
      [
        -260,
        'Eleven of our volunteers are under 25. Each works towards a repair certificate with a retired engineer beside them, and leaves with a reference, a portfolio and a laptop they mended themselves. Three have gone on to apprenticeships since we started.',
      ],
    ],
  },
};

interface DemoBid {
  readonly title: string;
  readonly funder: string;
  readonly fund?: string;
  readonly stage: string;
  readonly owner: 'priya' | 'connor';
  readonly summary?: string;
  readonly asked?: number;
  /** All of these are days from seeding. */
  readonly started: number;
  readonly deadline?: number;
  readonly sent?: number;
  readonly expected?: number;
  readonly decided?: number;
  readonly work?: readonly [starts: number, ends: number];
  readonly awarded?: number;
  readonly reason?: string;
  readonly feedback?: string;
  readonly learned?: string;
  readonly questions?: readonly {
    readonly ask: string;
    readonly limit?: number;
    readonly answer?: string;
    readonly ready?: boolean;
    /** The kept answer it started from. */
    readonly from?: string;
  }[];
  readonly budget?: readonly (readonly [
    heading: string,
    what: string,
    year: number,
    paidBy: 'funder' | 'us' | 'others',
    pounds: number,
  ])[];
  readonly notes?: readonly (readonly [days: number, by: 'priya' | 'connor', body: string])[];
  readonly reports?: readonly (readonly [name: string, due: number, sent?: number])[];
  readonly files?: readonly (readonly [file: string, what: string, days: number])[];
  readonly task?: readonly [title: string, due: number, who: 'priya' | 'connor'];
  /** Put forward to be signed off: when, and when it was, unless it still waits. */
  readonly signOff?: readonly [asked: number, signed?: number];
}

/** The ones a visitor would open, in full. */
const working: readonly DemoBid[] = [
  {
    title: 'Two years of drop-ins in the villages',
    funder: 'Merrowdale Trust',
    fund: 'People First programme',
    stage: 'Checking',
    owner: 'connor',
    summary:
      'A part-time tutor to run a weekly drop-in in Low Fellgate and Edderby Colliery, where there is no library and no bus after four.',
    asked: 24_000,
    started: -39,
    deadline: 9,
    work: [100, 830],
    questions: [
      {
        ask: 'Who are you?',
        limit: 100,
        answer: WHO_WE_ARE,
        ready: true,
        from: 'Who we are, in 80 words',
      },
      {
        ask: 'What is the need for this work?',
        limit: 150,
        answer: THE_NEED,
        ready: true,
        from: 'Why people here are offline',
      },
      {
        ask: 'What will you do with the grant?',
        limit: 200,
        answer:
          'We will employ a tutor for two days a week for two years. Each week they will run a morning in Low Fellgate village hall and an afternoon in the welfare hall at Edderby Colliery, with four volunteers and ten laptops we have refurbished. People can walk in with anything, from a bus pass renewal to a first email address. In the second year, people who came in the first will help to run the sessions.',
        ready: true,
      },
      {
        ask: 'How will you know it has worked?',
        limit: 150,
        answer: RESULTS,
        ready: true,
        from: 'How we know it works',
      },
      {
        ask: 'What happens when our grant ends?',
        limit: 150,
        answer: AFTER,
        ready: true,
        from: 'What happens when the money ends',
      },
    ],
    budget: [
      ['Staff pay', 'Tutor, two days a week', 1, 'funder', 9_600],
      ['Staff pay', 'Tutor, two days a week', 2, 'funder', 9_900],
      ['Rent and running costs', 'Two halls, one session a week each', 1, 'funder', 1_450],
      ['Rent and running costs', 'Two halls, one session a week each', 2, 'funder', 1_500],
      ['Travel', 'Van and mileage', 1, 'funder', 770],
      ['Travel', 'Van and mileage', 2, 'funder', 780],
      ['Equipment and materials', 'Ten refurbished laptops', 1, 'us', 460],
      ['Volunteers', 'Expenses', 1, 'others', 300],
      ['Volunteers', 'Expenses', 2, 'others', 300],
    ],
    notes: [
      [
        -30,
        'connor',
        'Rang the trust. They will fund a post, but not a van, so the van stays as mileage.',
      ],
      [-6, 'priya', 'Read it through. The need section is much better with the bus fare in it.'],
    ],
    task: ['Get the village hall to confirm the hire rate in writing', 4, 'connor'],
    signOff: [-1],
  },
  {
    title: 'A repair workshop run by young people',
    funder: 'Peverdown Youth Fund',
    fund: 'Making Things Work',
    stage: 'Writing',
    owner: 'priya',
    summary:
      'Saturday repair sessions planned and run by volunteers aged 14 to 21, with a certificate at the end.',
    asked: 14_500,
    started: -19,
    deadline: 23,
    work: [120, 480],
    questions: [
      {
        ask: 'How have young people shaped this idea?',
        limit: 60,
        answer:
          'Our eleven young volunteers asked for it. They told us that weekday evenings clash with college and that they would rather teach each other than be taught. Four of them have drawn up the timetable, chosen the first ten repairs to learn, and priced the tools. They will sit on the group that spends the money, with a vote each, and two of them will meet you if you visit.',
        ready: false,
      },
      {
        ask: 'What will they do and learn?',
        limit: 150,
        answer:
          'Eleven of our volunteers are under 25. Each works towards a repair certificate with a retired engineer beside them, and leaves with a reference, a portfolio and a laptop they mended themselves. Three have gone on to apprenticeships since we started.',
        ready: true,
        from: 'Young volunteers and what they get from it',
      },
      {
        ask: 'How will you keep them safe?',
        limit: 150,
        answer: SAFE,
        ready: true,
        from: 'How we keep people safe',
      },
      { ask: 'What else do you want to tell us?', limit: 100 },
    ],
    budget: [
      ['Staff pay', 'Workshop lead, one day a week', 1, 'funder', 6_900],
      ['Equipment and materials', 'Tools, parts and a safe bench', 1, 'funder', 4_100],
      ['Training', 'Certificates for sixteen people', 1, 'funder', 1_900],
      ['Rent and running costs', 'Saturday opening', 1, 'us', 1_200],
    ],
    notes: [
      [
        -12,
        'priya',
        'Nkechi says retired volunteers are fine, as long as young people are in charge.',
      ],
    ],
  },
  {
    title: 'Tablets for the sheltered housing scheme',
    funder: 'Fennimere Community Foundation',
    fund: 'Quick grants',
    stage: 'Writing',
    owner: 'connor',
    summary: 'Ten tablets and a six-week course in the common room at Staithe Court.',
    asked: 2_400,
    started: -24,
    deadline: -2,
    questions: [
      {
        ask: 'What do you want to buy or do?',
        limit: 100,
        answer:
          'Ten tablets with large text and a stand, and six weekly sessions with two of our volunteers.',
        ready: true,
      },
      { ask: 'Who will benefit, and how many of them?', limit: 100 },
    ],
  },
  {
    title: 'Core costs for three years',
    funder: 'Quillhaven Foundation',
    fund: 'Stronger Places',
    stage: 'Planning',
    owner: 'priya',
    summary: 'Rent, the manager’s post and somebody to raise money, so the rest of us can stop.',
    started: -8,
    deadline: 58,
  },
  {
    title: 'Evening classes for job seekers',
    funder: 'Tarnwick Charitable Trust',
    fund: 'Trustees’ grants',
    stage: 'Sent',
    owner: 'connor',
    summary: 'Two evenings a week for people looking for work, with childcare paid for.',
    asked: 11_800,
    started: -80,
    deadline: -45,
    sent: -47,
    expected: -4,
    questions: [
      {
        ask: 'Letter to the trustees',
        answer: `${WHO_WE_ARE}\n\n${THE_NEED}`,
        ready: true,
        from: 'Who we are, in 80 words',
      },
    ],
    budget: [
      ['Staff pay', 'Tutor, two evenings a week', 1, 'funder', 7_400],
      ['Volunteers', 'Childcare, two evenings a week', 1, 'funder', 3_200],
      ['Rent and running costs', 'Heating and light', 1, 'funder', 1_200],
    ],
    signOff: [-50, -48],
    files: [['Letter to the trustees.pdf', 'The letter, as it was posted', -47]],
    notes: [
      [
        -3,
        'connor',
        'No answer yet. They said the trustees met last week, so I will ring on Monday.',
      ],
    ],
  },
  {
    title: 'Tools for the mending bench',
    funder: 'Loomsby Mill Trust',
    fund: 'Mend and Make',
    stage: 'Questions from the funder',
    owner: 'connor',
    summary: 'A second bench, better lighting and the tools to work on tablets and phones.',
    asked: 7_250,
    started: -50,
    deadline: -14,
    sent: -16,
    expected: 38,
    questions: [
      {
        ask: 'What would you make or mend?',
        limit: 200,
        answer:
          'Phones and tablets, which make up a third of what people bring in and which we have to turn away. The new bench would let us take forty more repairs a month.',
        ready: true,
      },
    ],
    budget: [
      ['Equipment and materials', 'Bench, lighting and extraction', 1, 'funder', 3_900],
      ['Equipment and materials', 'Tools for phones and tablets', 1, 'funder', 2_550],
      ['Training', 'A two-day course for four volunteers', 1, 'funder', 800],
    ],
    signOff: [-19, -17],
    notes: [
      [
        -5,
        'connor',
        'Harriet asked whether the bench could be used by the men’s shed too. I said yes, on Tuesdays.',
      ],
    ],
  },
  {
    title: 'Laptops for families without one',
    funder: 'Hollinsea Community Foundation',
    fund: 'Digital Inclusion Fund',
    stage: 'Won',
    owner: 'priya',
    summary:
      'Seventy refurbished laptops for families referred by three schools, with help to set them up.',
    asked: 9_600,
    started: -86,
    deadline: -58,
    sent: -60,
    expected: -30,
    decided: -31,
    awarded: 8_500,
    reason: 'Strong fit with their aims',
    feedback:
      'The panel liked that schools would choose the families. It asked us to do without the leaflets.',
    learned: 'Get the schools’ letters in early. They were what the panel talked about.',
    questions: [
      {
        ask: 'What will you do?',
        limit: 250,
        answer:
          'We will refurbish seventy laptops and give them to families that three primary schools choose, with a visit to set each one up.',
        ready: true,
      },
      {
        ask: 'How will you know it worked?',
        limit: 150,
        answer: RESULTS,
        ready: true,
        from: 'How we know it works',
      },
    ],
    budget: [
      ['Equipment and materials', 'Parts for seventy laptops', 1, 'funder', 3_220],
      ['Staff pay', 'Home visits', 1, 'funder', 5_280],
      ['Rent and running costs', 'Share of the workshop', 1, 'funder', 1_100],
    ],
    signOff: [-64, -62],
    reports: [
      ['How the first ten families got on', 20],
      ['Final report', 330],
    ],
    files: [['Offer letter.pdf', 'The offer, with their conditions', -30]],
  },
  {
    title: 'Opening on Saturdays',
    funder: 'Merrowdale Trust',
    stage: 'Won',
    owner: 'connor',
    summary: 'A keyholder and heating for a year of Saturday mornings.',
    asked: 12_000,
    started: -350,
    sent: -320,
    decided: -262,
    awarded: 12_000,
    reason: 'They know our work',
    learned: 'They fund the second year if the first report is on time.',
    signOff: [-324, -322],
    reports: [
      ['Six months in', -75, -79],
      ['A year of Saturdays', -6],
    ],
  },
];

/** Four years of the rest, for the figures: title, funder, days sent and decided, pounds, what came of it. */
const past: readonly (readonly [
  title: string,
  funder: string,
  owner: 'priya' | 'connor',
  sent: number,
  decided: number,
  asked: number,
  awarded: number | null,
  reason: string,
])[] = [
  [
    'Chargers and cables',
    'Fennimere Community Foundation',
    'connor',
    -190,
    -160,
    1_800,
    1_800,
    'They know our work',
  ],
  [
    'Teaching teachers',
    'Quillhaven Foundation',
    'priya',
    -240,
    -150,
    48_000,
    null,
    'More good bids than money',
  ],
  [
    'A summer of repairs',
    'Peverdown Youth Fund',
    'priya',
    -290,
    -205,
    9_800,
    9_000,
    'Strong fit with their aims',
  ],
  [
    'Broadband for refugees',
    'Tarnwick Charitable Trust',
    'connor',
    -300,
    -230,
    6_500,
    null,
    'The case was not strong enough',
  ],
  [
    'New drives',
    'Loomsby Mill Trust',
    'connor',
    -430,
    -385,
    4_200,
    4_200,
    'Strong fit with their aims',
  ],
  [
    'Winter warm room',
    'Hollinsea Community Foundation',
    'priya',
    -450,
    -400,
    3_500,
    3_500,
    'They know our work',
  ],
  [
    'Mobile classroom',
    'Quillhaven Foundation',
    'priya',
    -520,
    -425,
    65_000,
    null,
    'The budget raised questions',
  ],
  [
    'Digital champions',
    'Merrowdale Trust',
    'priya',
    -560,
    -480,
    18_000,
    15_000,
    'Strong fit with their aims',
  ],
  [
    'Coding club',
    'Peverdown Youth Fund',
    'connor',
    -610,
    -540,
    7_400,
    null,
    'More good bids than money',
  ],
  [
    'Large screens for low vision',
    'Fennimere Community Foundation',
    'connor',
    -640,
    -610,
    2_200,
    2_200,
    'Strong fit with their aims',
  ],
  [
    'Shopfront repairs',
    'Tarnwick Charitable Trust',
    'priya',
    -760,
    -690,
    8_000,
    5_000,
    'They know our work',
  ],
  [
    'Laptop library',
    'Hollinsea Community Foundation',
    'priya',
    -820,
    -770,
    6_000,
    6_000,
    'Strong fit with their aims',
  ],
  ['A van', 'Loomsby Mill Trust', 'priya', -870, -800, 14_000, null, 'Did not fit their aims'],
  [
    'Online safety evenings',
    'Fennimere Community Foundation',
    'connor',
    -900,
    -870,
    1_500,
    null,
    'More good bids than money',
  ],
  [
    'First paid post',
    'Merrowdale Trust',
    'priya',
    -1_000,
    -920,
    16_000,
    12_000,
    'Strong fit with their aims',
  ],
  [
    'Moving to Pit Row',
    'Tarnwick Charitable Trust',
    'priya',
    -1_180,
    -1_110,
    5_000,
    5_000,
    'They know our work',
  ],
  [
    'Work placements',
    'Peverdown Youth Fund',
    'priya',
    -1_240,
    -1_160,
    8_800,
    null,
    'The case was not strong enough',
  ],
  [
    'Getting started',
    'Hollinsea Community Foundation',
    'priya',
    -1_300,
    -1_250,
    2_500,
    2_500,
    'Strong fit with their aims',
  ],
];

const history: readonly DemoBid[] = [
  ...past.map(([title, funder, owner, sent, decided, asked, awarded, reason]): DemoBid => ({
    title,
    funder,
    owner,
    stage: awarded === null ? 'Not successful' : 'Won',
    started: sent - 25,
    sent,
    decided,
    asked,
    reason,
    ...(awarded === null ? {} : { awarded }),
  })),
  {
    title: 'Neighbourhood tech days in Yorkshire',
    funder: 'The Oddfield Bequest',
    fund: 'Yorkshire Neighbours',
    stage: 'Decided not to send',
    owner: 'connor',
    asked: 4_000,
    started: -430,
    decided: -420,
    reason: 'Did not fit their aims',
    learned: 'Check where they fund before writing anything.',
  },
];

const minor = (pounds: number | undefined) => (pounds === undefined ? null : pounds * 100);
const day = (days: number | undefined) => (days === undefined ? null : dateOn(days));

const tables = [
  'setting',
  'stage',
  'choice',
  'fit_question',
  'funder',
  'funder_contact',
  'fund',
  'answer',
  'bid',
  'bid_question',
  'bid_file',
  'bid_report',
];
const stampedOnce = ['fit_check', 'answer_version', 'budget_line', 'bid_note'];

/** Writes the Den's bids. The Den is the tenant set, and `addFile` files one with nothing behind it. */
export async function writeBids(
  den: PartWriter,
  addFile: (writer: PartWriter, name: string, by: string) => Promise<string>,
): Promise<void> {
  const { client, insert, tenantId } = den;
  const who = { priya: den.member('tenant_admin'), connor: den.member('bid_manager') };
  const made = (days: number, by: string) => ({
    tenant_id: tenantId,
    created_by: by,
    created_at: at(days),
  });
  const written = (days: number, by: string, changed = days) => ({
    ...made(days, by),
    updated_by: by,
    updated_at: at(changed),
  });
  const FIRST = -1_340;
  const id = (map: ReadonlyMap<string, string>, name: string): string => {
    const found = map.get(name);
    if (found === undefined) throw new Error(`The demo's bids name no “${name}”.`);
    return found;
  };

  // Being an administrator does not let her sign bids off: that is a role of its own.
  await client.query("UPDATE app.membership SET roles = roles || '{bid_signatory}' WHERE id = $1", [
    who.priya,
  ]);

  await backdated(
    client,
    [
      ...[...tables, ...stampedOnce].map((table) => [`finder.${table}`, 'set_created_at'] as const),
      ...tables.map((table) => [`finder.${table}`, 'set_updated_at'] as const),
      // A bid is written here as it ended up, with the parts it was sent with.
      ['finder.bid_question', 'keep_sent_part'],
      ['finder.budget_line', 'keep_sent_part'],
      ['app.workflow_definition', 'set_created_at'],
      ['app.workflow_definition', 'check_workflow_definition'],
      ['app.workflow_definition_version', 'set_created_at'],
      ['app.workflow_definition_version', 'check_workflow_definition_version'],
      ['app.approval_request', 'check_approval_request'],
      ['app.approval_decision', 'check_approval_decision'],
    ],
    async () => {
      await insert('finder.setting', {
        ...written(FIRST, who.priya, -70),
        sign_off: 'over',
        sign_off_over_minor: 500_000,
        looking_for: ['digital', 'laptops', 'online skills', 'training', 'youth', 'repair'],
        looking_in: ['E12000001', 'E12000002'],
      });
      const stageIds = new Map<string, string>();
      for (const [position, [name, kind]] of bidStages.entries()) {
        const row = { ...written(FIRST, who.priya), name, kind, position };
        stageIds.set(name, await insert('finder.stage', row));
      }
      const choiceIds = new Map<string, string>();
      for (const [list, names] of Object.entries(bidChoices)) {
        for (const [position, name] of names.entries()) {
          const row = { ...written(FIRST, who.priya), list, name, position };
          choiceIds.set(name, await insert('finder.choice', row));
        }
      }
      const questionIds: string[] = [];
      for (const [position, [question, guidance, weight, must]] of fitQuestions.entries()) {
        questionIds.push(
          await insert('finder.fit_question', {
            ...written(FIRST, who.priya),
            question,
            guidance: guidance === '' ? null : guidance,
            weight,
            must,
            position,
          }),
        );
      }

      // The Funding Map holds the same made-up funders, under ids of its own.
      // Only its loaders and the API may read them.
      await client.query('SET LOCAL ROLE owner_atlas_add_open_grants');
      const { rows: open } = await client.query<{ id: string; name: string }>(
        'SELECT id, name FROM atlas.open_funder WHERE name = ANY ($1)',
        [Object.keys(funders)],
      );
      await client.query('RESET ROLE');
      const openIds = new Map(open.map((row) => [row.name, row.id]));
      const funderIds = new Map<string, string>();
      for (const [index, [name, funder]] of Object.entries(funders).entries()) {
        const funderId = await insert('finder.funder', {
          ...written(FIRST + index * 9, who.priya, -200 + index * 12),
          name,
          about: funder.about,
          website: funder.website ?? null,
          open_funder_id: openIds.get(name) ?? null,
          owner_id: funder.owner === undefined ? null : who[funder.owner],
          archived_at: funder.archived === true ? at(-419) : null,
        });
        funderIds.set(name, funderId);
        if (funder.contact === undefined) continue;
        const [given, family, role] = funder.contact;
        await insert('finder.funder_contact', {
          ...written(-400 + index * 20, who.connor),
          funder_id: funderId,
          person_id: await addPerson(
            den,
            [given, family],
            `${given}.${family}@funders.${den.tenant.slug}.example`.toLowerCase(),
          ),
          role,
          is_main: true,
        });
      }

      const fundIds = new Map<string, string>();
      for (const [name, fund] of Object.entries(funds)) {
        const noted = fund.fit?.[2] ?? -30;
        const fundId = await insert('finder.fund', {
          ...written(noted - 3, who.connor),
          funder_id: id(funderIds, fund.funder),
          name,
          about: fund.about,
          currency: 'GBP',
          smallest_minor: minor(fund.smallest),
          largest_minor: minor(fund.largest),
          opens_on: day(fund.opens),
          closes_on: day(fund.closes),
          decision_on: day(fund.decides),
          archived_at: fund.archived === true ? at(-418) : null,
        });
        fundIds.set(name, fundId);
        if (fund.fit === undefined) continue;
        const [codes, decision, days, note] = fund.fit;
        const answers = fitQuestions.map(([question, , weight, must], index) => ({
          questionId: questionIds[index],
          question,
          weight,
          must,
          answer: ANSWERS[codes[index] as keyof typeof ANSWERS],
          note: null,
        }));
        const known = answers.filter(({ answer }) => WORTH[answer] !== null);
        const all = known.reduce((sum, { weight }) => sum + weight, 0);
        const yes = known.reduce(
          (sum, { answer, weight }) => sum + weight * (WORTH[answer] ?? 0),
          0,
        );
        await insert('finder.fit_check', {
          ...made(days, who.connor),
          fund_id: fundId,
          answers: JSON.stringify(answers),
          score: Math.round((100 * yes) / all),
          ruled_out: answers.some(({ must, answer }) => must && answer === 'no'),
          decision,
          note: note ?? null,
        });
      }

      const latestVersion = new Map<string, string>();
      for (const [title, answer] of Object.entries(kept)) {
        const first = answer.versions[0]?.[0] ?? FIRST;
        const answerId = await insert('finder.answer', {
          ...written(first, who.connor, answer.versions.at(-1)?.[0]),
          title,
          topic_id: id(choiceIds, answer.topic),
          review_on: day(answer.review),
        });
        for (const [index, [days, body]] of answer.versions.entries()) {
          const row = { ...made(days, who.connor), answer_id: answerId, number: index + 1, body };
          latestVersion.set(title, await insert('finder.answer_version', row));
        }
      }

      const definition = await insert('app.workflow_definition', {
        ...made(-330, who.connor),
        key: shippedBidWorkflow.key,
      });
      const version = await insert('app.workflow_definition_version', {
        ...made(-330, who.connor),
        definition_id: definition,
        version: 1,
        document: JSON.stringify(shippedBidWorkflow),
      });

      for (const bid of [...history, ...working]) {
        const owner = who[bid.owner];
        const last = bid.decided ?? bid.sent ?? Math.min(-1, bid.started + 15);
        const bidId = await insert('finder.bid', {
          ...written(bid.started, owner, last),
          title: bid.title,
          funder_id: id(funderIds, bid.funder),
          fund_id: bid.fund === undefined ? null : id(fundIds, bid.fund),
          stage_id: id(stageIds, bid.stage),
          state: bidStages.find(([name]) => name === bid.stage)?.[1],
          owner_id: owner,
          summary: bid.summary ?? null,
          currency: 'GBP',
          asked_minor: minor(bid.asked),
          starts_on: day(bid.work?.[0]),
          ends_on: day(bid.work?.[1]),
          deadline_on: day(bid.deadline),
          expected_on: day(bid.expected),
          sent_on: day(bid.sent),
          decided_on: day(bid.decided),
          awarded_minor: minor(bid.awarded),
          reason_id: bid.reason === undefined ? null : id(choiceIds, bid.reason),
          feedback: bid.feedback ?? null,
          learned: bid.learned ?? null,
        });
        for (const [position, question] of (bid.questions ?? []).entries()) {
          await insert('finder.bid_question', {
            ...written(bid.started + 2, owner),
            bid_id: bidId,
            position,
            question: question.ask,
            limit_kind: question.limit === undefined ? null : 'words',
            limit_count: question.limit ?? null,
            answer: question.answer ?? null,
            ready: question.ready ?? false,
            answer_version_id:
              question.from === undefined ? null : id(latestVersion, question.from),
          });
        }
        for (const [position, line] of (bid.budget ?? []).entries()) {
          const [heading, what, year, paidBy, pounds] = line;
          await insert('finder.budget_line', {
            ...made(bid.started + 3, owner),
            bid_id: bidId,
            position,
            heading_id: id(choiceIds, heading),
            what,
            year,
            paid_by: paidBy,
            amount_minor: pounds * 100,
          });
        }
        for (const [days, by, body] of bid.notes ?? []) {
          await insert('finder.bid_note', { ...made(days, who[by]), bid_id: bidId, body });
        }
        for (const [name, due, sent] of bid.reports ?? []) {
          await insert('finder.bid_report', {
            ...written(bid.decided ?? bid.started, owner),
            bid_id: bidId,
            name,
            due_on: dateOn(due),
            sent_on: day(sent),
          });
        }
        for (const [file, what, days] of bid.files ?? []) {
          await insert('finder.bid_file', {
            ...written(days, owner),
            bid_id: bidId,
            file_id: await addFile(den, file, owner),
            what,
          });
        }
        if (bid.task !== undefined) {
          const [title, due, assignee] = bid.task;
          const taskId = await insert('app.task', {
            tenant_id: tenantId,
            title,
            status: 'open',
            assignee_id: who[assignee],
            due_on: dateOn(due),
            created_by: who.priya,
            updated_by: who.priya,
          });
          await insert('finder.bid_task', { tenant_id: tenantId, task_id: taskId, bid_id: bidId });
        }
        if (bid.signOff !== undefined) {
          const [asked, signed] = bid.signOff;
          // Whoever did not ask signs it off, as nobody may sign off their own.
          const request = await insert('app.approval_request', {
            tenant_id: tenantId,
            definition_version_id: version,
            definition_key: shippedBidWorkflow.key,
            step_id: 'sign_off',
            required_approvals: 1,
            requested_by: who.connor,
            requested_at: at(asked),
            updated_at: at(signed ?? asked),
            ...(signed === undefined
              ? {}
              : {
                  status: 'approved',
                  closed_at: at(signed),
                  closed_by: who.priya,
                  retain_until: at(signed + KEPT),
                }),
          });
          if (signed !== undefined) {
            await insert('app.approval_decision', {
              tenant_id: tenantId,
              request_id: request,
              decided_by: who.priya,
              outcome: 'approve',
              decided_at: at(signed),
              retain_until: at(signed + KEPT),
            });
          }
          await insert('finder.bid_approval', {
            tenant_id: tenantId,
            bid_id: bidId,
            approval_request_id: request,
            put_forward: JSON.stringify({
              funderId: id(funderIds, bid.funder),
              fundId: bid.fund === undefined ? null : id(fundIds, bid.fund),
              currency: 'GBP',
              askedMinor: minor(bid.asked),
              questions: (bid.questions ?? []).map(({ ask, answer }) => ({
                question: ask,
                answer: answer ?? null,
              })),
              budget: (bid.budget ?? []).map(([, what, year, paidBy, pounds]) => ({
                what,
                year,
                paidBy,
                amountMinor: pounds * 100,
              })),
            }),
          });
        }
      }
    },
  );
}
