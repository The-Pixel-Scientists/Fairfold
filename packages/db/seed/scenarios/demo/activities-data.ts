// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the demo funder does itself, for activities.ts to write: its words,
// its buying rules, who it works with and nine projects. Everyone here is
// invented. Days are counted from the day the seed runs and amounts are in
// pounds, so the page looks the same whenever the demo is reset.

import type { Organisation } from '../wave1/write.ts';

const words = (entries: Readonly<Record<string, string>>) =>
  Object.entries(entries).map(([key, label]) => ({ key, label, archived: false }));
const stage = (key: string, label: string, phase: 'before' | 'during' | 'after') => ({
  key,
  label,
  archived: false,
  phase,
});
const category = (key: string, label: string, support = false) => ({
  key,
  label,
  archived: false,
  support,
});
const activity = (key: string, label: string, description: string) => ({
  key,
  label,
  archived: false,
  description,
});

/** The funder's own words for its work. */
export const demoActivityWords = {
  kinds: words({
    service: 'Service we run',
    event: 'Event',
    research: 'Research',
    campaign: 'Campaign',
    capital: 'Building or equipment',
  }),
  stages: [
    stage('idea', 'Idea', 'before'),
    stage('planned', 'Planned', 'before'),
    stage('running', 'Running', 'during'),
    stage('finishing', 'Finishing', 'during'),
    stage('evaluating', 'Learning from it', 'after'),
  ],
  teamRoles: words({
    delivery: 'Delivery',
    oversight: 'Oversight',
    advice: 'Advice',
    administration: 'Administration',
  }),
  partnerRoles: words({
    delivery: 'Delivers part of it',
    host: 'Gives us the space',
    adviser: 'Advises',
    participant: 'Takes part',
  }),
  costCategories: [
    category('staff', 'Staff time'),
    category('services', 'Services and consultants'),
    category('events', 'Events and venues'),
    category('materials', 'Materials and equipment'),
    category('travel', 'Travel and volunteers’ expenses'),
    category('communications', 'Communications'),
    category('management', 'Management and administration', true),
  ],
  activities: [
    activity(
      'online',
      'Getting people online',
      'Devices, connections and patient help for people shut out by not being online.',
    ),
    activity(
      'skills',
      'Skills and good jobs',
      'Learning in science, technology, maths and enterprise that leads to work on the coast.',
    ),
    activity(
      'neighbourhoods',
      'Stronger neighbourhoods',
      'Groups, places and events that bring together people who would not otherwise meet.',
    ),
    activity(
      'environment',
      'A cleaner coast',
      'Cutting carbon and looking after the shore between Hollinsea and Coldwell.',
    ),
  ],
  supportKinds: words({
    advice: 'Advice',
    training: 'Training',
    introductions: 'Introductions',
    visit: 'Visit',
    review: 'Comments on a plan or draft',
  }),
};

export const demoBuyingRules = [
  { fromMinor: 0, quotes: 1, approval: false, note: 'Choose a supplier who is good value.' },
  {
    fromMinor: 1_000_00,
    quotes: 2,
    approval: true,
    note: 'Ask at least one supplier from Hollinsea or the villages.',
  },
  { fromMinor: 5_000_00, quotes: 3, approval: true, note: '' },
  {
    fromMinor: 50_000_00,
    quotes: 3,
    approval: true,
    note: 'Invite tenders in writing, and keep how each one was scored with the purchase.',
  },
];

/** The charitable activity each programme's grants are reported under, by its title. */
export const programmeActivities: Readonly<Record<string, string>> = {
  'Neighbourhood Fund': 'neighbourhoods',
  'Digital Inclusion Fund': 'online',
  'Skills for Tomorrow Fund': 'skills',
  'Young Makers Fund': 'skills',
  'Net Zero Coast Challenge': 'environment',
  // The Coast Code Prize has none yet, so the report has something to ask for.
};

const place = (name: string, legalForm: string, address: string, town: string, last: string) =>
  ({
    name,
    legalForm,
    addressLine1: address,
    town,
    postcode: `ZZ99 ${last}`,
  }) satisfies Organisation;

/** Who the projects work with and buy from, all invented. */
export const others = {
  library: place(
    'Hollinsea Library Trust',
    'registered_charity',
    '2 Market Place',
    'Hollinsea',
    '2MP',
  ),
  college: place('Brantmoor College', 'other', 'College Road', 'Brantmoor', '6CR'),
  university: place(
    'Coldwell Centre for Coastal Research',
    'other',
    'Dale House',
    'Coldwell Staithes',
    '7DH',
  ),
  port: place('Hollinsea Harbour Company', 'other', 'Harbour Office', 'Hollinsea', '1HO'),
  tutors: place(
    'Kettlewick Digital Tutors',
    'community_interest_company',
    '14 Mill Row',
    'Kettlewick',
    '4MR',
  ),
  devices: place('Second Tide Computers', 'other', 'Unit 3, Quayside', 'Hollinsea', '3QS'),
  laptops: place('Brantmoor Office Supplies', 'other', '31 High Street', 'Brantmoor', '3HS'),
  broadband: place('Tideline Business Networks', 'other', 'Signal House', 'Hollinsea', '1QT'),
  marquees: place('Edderby Event Hire', 'other', 'Colliery Yard', 'Edderby Colliery', '5CY'),
  staging: place('North Dale Staging', 'other', '8 Dale Road', 'Brantmoor', '6DR'),
  print: place(
    'Low Fellgate Press',
    'community_benefit_society',
    'The Old Smithy',
    'Low Fellgate',
    '4OS',
  ),
  boats: place('Fellgate Boatbuilders', 'other', 'Slipway Yard', 'Low Fellgate', '4SY'),
  joiners: place('Staithes Joinery', 'other', 'Net Loft Lane', 'Coldwell Staithes', '7NL'),
  builders: place('Hollinsea Building Services', 'other', '5 Rope Walk', 'Hollinsea', '1RW'),
  skips: place('Clear Shore Waste', 'community_interest_company', 'Dock Road', 'Hollinsea', '1DR'),
} as const;

export type Other = keyof typeof others;
export type Member = 'lead' | 'officer' | 'approver' | 'analyst';
/** Days from seeding, and pounds. */
type Cost = readonly [category: string, description: string, days: number, pounds: number];

export interface DemoContract {
  readonly supplier: Other;
  readonly reference: string;
  readonly title: string;
  readonly category: string;
  readonly pounds: number;
  readonly signed: number;
  readonly starts: number;
  readonly ends: number;
  readonly notice?: number;
  readonly renews?: true;
  /** When it is paid; `true` once it has been, a few days after it was due. */
  readonly payments: readonly (readonly [
    days: number,
    pounds: number,
    paid: boolean,
    what?: string,
  ])[];
  readonly ended?: readonly [days: number, note: string];
  readonly warnings?: readonly string[];
  readonly reason?: string;
}

export interface DemoPurchase {
  readonly title: string;
  readonly need: string;
  readonly category: string;
  readonly estimate: number;
  readonly asked: number;
  readonly neededBy?: number;
  readonly quotes: readonly (readonly [
    supplier: Other,
    pounds: number,
    received: number,
    validUntil?: number,
    note?: string,
  ])[];
  /** The quote put forward, by its place in the list. */
  readonly put?: {
    readonly quote: number;
    readonly days: number;
    readonly reason: string;
    readonly wanted: number;
    readonly warnings?: readonly string[];
    readonly outcome: 'waiting' | 'approved' | 'rejected';
  };
  readonly cancelled?: readonly [days: number, reason: string];
  readonly contract?: DemoContract;
}

export interface DemoProject {
  readonly reference: string;
  readonly name: string;
  readonly summary: string;
  readonly kind: string;
  readonly stage: string;
  readonly activity: string | null;
  readonly starts: number;
  readonly ends: number;
  readonly framework?: true;
  readonly budget?: readonly (readonly [category: string, description: string, pounds: number])[];
  /** A milestone's name, the day it is due and the day it was reached. */
  readonly milestones?: readonly (readonly [
    string,
    due: number,
    done: number | null,
    note?: string,
  ])[];
  readonly team?: readonly (readonly [Member, role: string])[];
  readonly partners?: readonly (readonly [Other, role: string, note?: string])[];
  readonly costs?: readonly Cost[];
  readonly purchases?: readonly DemoPurchase[];
  /** Agreed without a purchase on record, as small or older ones are. */
  readonly contracts?: readonly DemoContract[];
  readonly closed?: readonly [days: number, note: string];
  /** Results in Impact: the indicator, how many full quarters back, the figure and a note. */
  readonly results?: readonly (readonly [string, back: number, value: number, note?: string])[];
}

/** One cost a month from `from` to `to`, a little more or less each time, and none still to come. */
const monthly = (
  key: string,
  description: string,
  from: number,
  to: number,
  pounds: number,
): Cost[] =>
  Array.from({ length: Math.floor((to - from) / 30.4) }, (_, month): Cost => {
    const wobble = [0, 6, -4, 3, -7, 5, 1][month % 7] ?? 0;
    return [
      key,
      description,
      Math.round(from + (month + 1) * 30.4),
      Math.round(pounds * (1 + wobble / 100)),
    ];
  }).filter(([, , days]) => days < -3);

/** `count` payments of `pounds`, `every` days apart, paid when they fall before today. */
const instalments = (
  first: number,
  count: number,
  pounds: number,
  every: number,
): DemoContract['payments'] =>
  Array.from({ length: count }, (_, index) => {
    const days = Math.round(first + index * every);
    return [days, pounds, days < -4] as const;
  });

const PAID_OFF = 'All the work was done and paid for.';

/** The projects, by the key funds.ts gives each its funds with. */
export const demoProjects = {
  hub: {
    reference: 'P-014',
    name: 'Harbour Digital Hub',
    summary:
      'A drop-in on the harbour front, open four days a week. People borrow a laptop, get connected and learn beside someone patient. We run it ourselves because no group nearby could take it on.',
    kind: 'service',
    stage: 'running',
    activity: 'online',
    starts: -596,
    ends: 134,
    framework: true,
    budget: [
      ['staff', 'Hub coordinator and two part-time helpers', 92_000],
      ['services', 'Tutors for the evening courses', 24_000],
      ['materials', 'Laptops, tablets and repairs', 21_000],
      ['events', 'Rent of the harbour office', 12_000],
      ['communications', 'Leaflets and the van livery', 3_000],
      ['management', 'Payroll, insurance and supervision', 9_000],
    ],
    milestones: [
      ['Hub opens', -560, -558],
      ['First hundred laptops lent', -380, -391],
      [
        'Evening courses start',
        -330,
        -322,
        'A fortnight late, because the tutors had to be checked first.',
      ],
      ['Year one reviewed by the trustees', -210, -204],
      ['Second van route agreed with the villages', -24, null],
      ['Decide who runs the hub after the project ends', 48, null],
      ['Hand over or close', 134, null],
    ],
    team: [
      ['lead', 'oversight'],
      ['officer', 'delivery'],
      ['analyst', 'advice'],
    ],
    partners: [
      [
        'port',
        'host',
        'The rooms on the ground floor of the harbour office, at half the usual rent.',
      ],
      ['library', 'delivery', 'Runs the hub on Saturdays with its own staff.'],
    ],
    costs: [
      ...monthly('staff', 'Hub wages', -596, 0, 3_920),
      ...monthly('events', 'Rent and heating', -596, 0, 505),
      ...monthly('management', 'Share of payroll and insurance', -596, 0, 372),
      ...monthly('travel', 'Volunteers’ bus fares', -560, 0, 46),
      ['communications', 'Leaflets for every door on the harbour side', -548, 740],
      ['communications', 'Livery for the van', -301, 1_180],
    ],
    purchases: [
      {
        title: 'Laptops to lend',
        need: 'Sixty refurbished laptops with a year’s warranty, wiped and set up ready to lend.',
        category: 'materials',
        estimate: 13_000,
        asked: -590,
        neededBy: -560,
        quotes: [
          ['devices', 11_940, -586, -556, 'Collects and recycles the ones that wear out.'],
          ['laptops', 14_400, -585, -555],
          ['broadband', 13_250, -583, -553],
        ],
        put: {
          quote: 0,
          days: -580,
          wanted: 3,
          reason: 'The lowest quote, a local firm, and the only one that takes old machines away.',
          outcome: 'approved',
        },
        contract: {
          supplier: 'devices',
          reference: 'C-021',
          title: 'Sixty refurbished laptops',
          category: 'materials',
          pounds: 11_940,
          signed: -574,
          starts: -574,
          ends: -209,
          payments: [
            [-570, 5_970, true, 'Half with the order'],
            [-551, 5_970, true, 'Half on delivery'],
          ],
          ended: [-205, PAID_OFF],
        },
      },
      {
        title: 'Evening tutors for two years',
        need: 'Two tutors for two evenings a week, in term time, who have taught adults before.',
        category: 'services',
        estimate: 22_000,
        asked: -402,
        neededBy: -330,
        quotes: [
          ['tutors', 21_600, -388, -340, 'Both tutors live in Kettlewick and know the villages.'],
          ['college', 26_400, -384, -330],
          ['library', 23_500, -380, -330],
        ],
        put: {
          quote: 0,
          days: -372,
          wanted: 3,
          reason: 'The lowest quote, and the tutors came out best when we watched a session.',
          outcome: 'approved',
        },
        contract: {
          supplier: 'tutors',
          reference: 'C-026',
          title: 'Evening courses at the hub',
          category: 'services',
          pounds: 21_600,
          signed: -360,
          starts: -335,
          ends: 130,
          notice: 60,
          payments: instalments(-300, 8, 2_700, 58),
        },
      },
      {
        title: 'Replacement tablets',
        need: 'Fifteen tablets for people who find a laptop too heavy to carry home.',
        category: 'materials',
        estimate: 3_200,
        asked: -12,
        neededBy: 30,
        quotes: [
          ['devices', 3_150, -8, 35],
          ['laptops', 2_890, -6, 22, 'New, with no trade-in.'],
        ],
        put: {
          quote: 0,
          days: -4,
          wanted: 2,
          warnings: ['not_cheapest'],
          reason:
            'Second Tide costs £260 more but repairs its tablets for two years. We paid £410 for repairs last year.',
          outcome: 'waiting',
        },
      },
    ],
    contracts: [
      {
        supplier: 'broadband',
        reference: 'C-022',
        title: 'Broadband at the harbour office',
        category: 'events',
        pounds: 1_080,
        signed: -588,
        starts: -585,
        ends: 9,
        notice: 30,
        renews: true,
        payments: instalments(-580, 6, 180, 118),
      },
    ],
    results: [
      ['reached', 4, 31],
      ['reached', 3, 44],
      ['reached', 2, 58, 'People who came at least three times, counted once each.'],
      ['reached', 1, 63, 'People who came at least three times, counted once each.'],
      ['devices', 2, 36],
      ['devices', 1, 29, 'Fewer than last quarter because sixteen laptops were being repaired.'],
      ['learning', 1, 212, 'Hours of evening teaching, times the people in the room.'],
    ],
  },
  skillsWeek: {
    reference: 'P-019',
    name: 'Coastal Skills Week 2027',
    summary:
      'Five days of open workshops, talks and visits for people thinking about work in the harbour, the wind farm and the workshops along the coast.',
    kind: 'event',
    stage: 'planned',
    activity: 'skills',
    starts: -70,
    ends: 158,
    framework: true,
    budget: [
      ['staff', 'Event organiser, three days a week', 14_500],
      ['events', 'Marquees, stages and rooms', 16_000],
      ['communications', 'Posters, programme and website', 4_200],
      ['travel', 'Buses for schools and the villages', 3_800],
    ],
    milestones: [
      ['Dates agreed with the harbour and the college', -35, -31],
      ['Programme agreed', 30, null],
      ['Bookings open', 62, null],
      ['The week itself', 118, null],
      ['Report to the trustees', 155, null],
    ],
    team: [
      ['officer', 'delivery'],
      ['lead', 'oversight'],
    ],
    partners: [
      ['college', 'host', 'Workshops and the big hall for all five days.'],
      ['port', 'participant', 'Two guided visits a day.'],
    ],
    costs: [
      ...monthly('staff', 'Event organiser', -70, 0, 2_050),
      ['communications', 'Holding page and first posters', -22, 640],
    ],
    purchases: [
      {
        title: 'Marquee and stage for the harbour day',
        need: 'A marquee for 200 people with a floor, a small stage and power, up for two days.',
        category: 'events',
        estimate: 7_500,
        asked: -39,
        neededBy: 116,
        quotes: [
          ['marquees', 7_180, -30, 44, 'Includes a crew on both days.'],
          ['staging', 7_900, -28, 40],
          ['builders', 9_600, -26, 34],
        ],
        put: {
          quote: 0,
          days: -20,
          wanted: 3,
          reason: 'The lowest of three, and they did the same job for the harbour regatta.',
          outcome: 'approved',
        },
      },
      {
        title: 'Programme and posters',
        need: 'A 24-page programme, 3,000 copies, and 200 posters.',
        category: 'communications',
        estimate: 1_900,
        asked: -9,
        neededBy: 70,
        quotes: [['print', 1_840, -5, 60]],
      },
    ],
  },
  lastWeek: {
    reference: 'P-011',
    name: 'Coastal Skills Week 2026',
    summary: 'The first skills week: five days of workshops, talks and visits.',
    kind: 'event',
    stage: 'evaluating',
    activity: 'skills',
    starts: -470,
    ends: -196,
    framework: true,
    budget: [
      ['staff', 'Event organiser', 13_000],
      ['events', 'Marquees, stages and rooms', 14_000],
      ['communications', 'Posters, programme and website', 3_500],
      ['travel', 'Buses for schools', 2_500],
    ],
    milestones: [
      ['Programme agreed', -340, -336],
      ['The week itself', -250, -250],
      ['Report to the trustees', -205, -198],
    ],
    team: [['officer', 'delivery']],
    partners: [['college', 'host']],
    costs: [
      ...monthly('staff', 'Event organiser', -470, -196, 1_470),
      ['events', 'College hall and workshops', -246, 4_100],
      ['communications', 'Programme and posters', -290, 2_960],
      ['travel', 'Eleven coaches for schools', -240, 2_310],
    ],
    contracts: [
      {
        supplier: 'marquees',
        reference: 'C-024',
        title: 'Marquee and stage, two days',
        category: 'events',
        pounds: 6_850,
        signed: -330,
        starts: -252,
        ends: -249,
        payments: [
          [-325, 1_850, true, 'Deposit'],
          [-240, 5_000, true, 'Balance'],
        ],
        ended: [-240, PAID_OFF],
      },
    ],
    closed: [
      -182,
      'Over 900 people came, twice what we planned for. The harbour visits filled first, so next year there are two a day. Schools from the villages could not come on the Friday.',
    ],
    results: [
      ['learners', 2, 41, 'People who finished one of the half-day courses.'],
      ['learning', 2, 318],
    ],
  },
  research: {
    reference: 'P-016',
    name: 'Who is still offline, and why',
    summary:
      'A survey of 1,200 homes and forty longer conversations, to find out who our grants and the hub are not reaching.',
    kind: 'research',
    stage: 'finishing',
    activity: 'online',
    starts: -318,
    ends: 26,
    budget: [
      ['services', 'Survey, interviews and the report', 27_000],
      ['staff', 'Running the project', 6_000],
      ['communications', 'Printing and the launch', 1_800],
    ],
    milestones: [
      ['Questions tested on thirty homes', -250, -247],
      ['Survey finished', -150, -128, 'Three weeks late. Bad weather kept the interviewers in.'],
      ['Draft report', -40, -33],
      ['Report published', 21, null],
    ],
    team: [
      ['analyst', 'delivery'],
      ['lead', 'oversight'],
    ],
    partners: [['university', 'delivery', 'Designed the survey and will write the report.']],
    costs: [
      ...monthly('staff', 'Running the project', -318, 0, 560),
      ['travel', 'Interviewers’ travel', -140, 385],
    ],
    purchases: [
      {
        title: 'Survey, interviews and a report',
        need: 'A research team who can run a door-to-door survey and talk to people who do not answer surveys.',
        category: 'services',
        estimate: 25_000,
        asked: -312,
        neededBy: -270,
        quotes: [
          ['university', 26_200, -300, -240, 'Will train six local people as interviewers.'],
          ['college', 24_900, -298, -240],
        ],
        put: {
          quote: 0,
          days: -290,
          wanted: 3,
          warnings: ['few_quotes', 'not_cheapest', 'over_estimate'],
          reason:
            'Five teams were asked and two replied. This one costs £1,300 more and trains local interviewers, who are more likely to be let in.',
          outcome: 'approved',
        },
        contract: {
          supplier: 'university',
          reference: 'C-028',
          title: 'Research into who is offline',
          category: 'services',
          pounds: 26_200,
          signed: -280,
          starts: -276,
          ends: 40,
          payments: [
            [-270, 7_860, true, 'On signing'],
            [-125, 10_480, true, 'When the survey finished'],
            [-9, 5_240, false, 'For the draft report'],
            [35, 2_620, false, 'When it is published'],
          ],
        },
      },
    ],
  },
  shore: {
    reference: 'P-017',
    name: 'Clean Shore Saturdays',
    summary:
      'Two Saturdays a month, volunteers clear a stretch of beach and sort what they find. Everything is weighed, and the figures go to the harbour company.',
    kind: 'campaign',
    stage: 'running',
    activity: 'environment',
    starts: -262,
    ends: 103,
    framework: true,
    budget: [
      ['staff', 'Volunteer organiser, one day a week', 6_500],
      ['materials', 'Grabbers, sacks, gloves and first aid', 1_400],
      ['services', 'Skips and safe disposal', 2_600],
      ['travel', 'Minibus and volunteers’ expenses', 1_100],
    ],
    milestones: [
      ['First Saturday', -248, -248],
      ['Ten tonnes cleared', -90, -71],
      ['Winter routes agreed with the harbour company', -30, -28],
      ['Decide whether to carry on next year', 74, null],
    ],
    team: [['officer', 'delivery']],
    partners: [
      ['port', 'adviser', 'Tells us which slipways are safe, and when.'],
      ['library', 'participant'],
    ],
    costs: [
      ...monthly('staff', 'Volunteer organiser', -262, 0, 655),
      ...monthly('travel', 'Minibus and fuel', -262, 0, 142),
      ['materials', 'Grabbers, sacks and gloves for sixty', -255, 1_310],
      ['materials', 'Waterproofs after the September storm', -96, 860],
    ],
    contracts: [
      {
        supplier: 'skips',
        reference: 'C-030',
        title: 'Skips and safe disposal',
        category: 'services',
        pounds: 4_320,
        signed: -256,
        starts: -250,
        ends: 100,
        notice: 28,
        payments: instalments(-220, 12, 360, 29),
        warnings: ['not_approved', 'over_budget'],
        reason:
          'Agreed by email in the week the project started, and no other firm locally may take fishing net. It costs more than we planned because there is far more net than we thought.',
      },
    ],
    results: [
      ['sessions', 2, 6],
      ['sessions', 1, 7],
    ],
  },
  network: {
    reference: 'P-008',
    name: 'Grantee Learning Network',
    summary:
      'Six meetings a year for the groups we fund, on what they choose: finding a treasurer, measuring what they do, keeping volunteers.',
    kind: 'service',
    stage: 'running',
    activity: 'neighbourhoods',
    starts: -965,
    ends: 130,
    budget: [
      ['staff', 'Network organiser, two days a week', 45_000],
      ['events', 'Rooms and lunches', 14_500],
      ['services', 'Speakers and trainers', 9_000],
      ['travel', 'Fares for smaller groups', 3_500],
    ],
    milestones: [
      ['First meeting', -930, -927],
      ['Fifty groups have come at least once', -600, -642],
      ['Survey of what the network changed', -190, -185],
      ['Plan for the next three years', 90, null],
    ],
    team: [
      ['officer', 'delivery'],
      ['approver', 'advice'],
    ],
    costs: [
      ...monthly('staff', 'Network organiser', -965, 0, 1_310),
      ...Array.from({ length: 16 }, (_, meeting): Cost => [
        'events',
        'Room and lunch for a meeting',
        -930 + meeting * 60,
        540 + ((meeting * 37) % 160),
      ]),
      ...Array.from({ length: 9 }, (_, session): Cost => [
        'services',
        'Speaker or trainer',
        -915 + session * 105,
        420 + ((session * 53) % 210),
      ]),
      ...monthly('travel', 'Fares for smaller groups', -930, 0, 78),
    ],
  },
  boathouse: {
    reference: 'P-020',
    name: 'Fellgate boathouse workshop',
    summary:
      'Fit out the ground floor of the old boathouse as a workshop that any group on the coast can book by the day.',
    kind: 'capital',
    stage: 'planned',
    activity: 'neighbourhoods',
    starts: 18,
    ends: 330,
    budget: [
      ['services', 'Building work', 58_000],
      ['materials', 'Benches, tools and dust extraction', 17_500],
      ['management', 'Architect, permissions and insurance', 8_500],
    ],
    milestones: [
      ['Building control approval', 12, null],
      ['Builder chosen', 46, null],
      ['Work starts', 75, null],
      ['Doors open', 300, null],
    ],
    team: [
      ['lead', 'delivery'],
      ['approver', 'oversight'],
    ],
    costs: [['management', 'Measured survey and drawings', -34, 1_950]],
    purchases: [
      {
        title: 'Fitting out the ground floor',
        need: 'New floor, wiring, windows and an accessible toilet. Tenders were invited in writing from five builders.',
        category: 'services',
        estimate: 56_000,
        asked: -45,
        neededBy: 75,
        quotes: [
          ['builders', 57_400, -14, 76, 'Can start in the second week.'],
          ['boats', 61_250, -13, 77],
          ['joiners', 54_900, -11, 48, 'Leaves out the accessible toilet.'],
        ],
      },
      {
        title: 'Dust extraction',
        need: 'An extractor for four machines, fitted and tested.',
        category: 'materials',
        estimate: 6_400,
        asked: -40,
        quotes: [['joiners', 8_300, -22, 10]],
        put: {
          quote: 0,
          days: -18,
          wanted: 3,
          warnings: ['few_quotes', 'over_estimate'],
          reason: 'Only one firm has been out to look at the building so far.',
          outcome: 'rejected',
        },
      },
    ],
  },
  callers: {
    reference: 'P-021',
    name: 'Phone friends',
    summary:
      'A weekly call for people who see nobody from one Sunday to the next. An idea from the learning network, still to be costed.',
    kind: 'service',
    stage: 'idea',
    activity: null,
    starts: 100,
    ends: 465,
  },
  crafts: {
    reference: 'P-005',
    name: 'Net loft craft sessions',
    summary: 'Weekly sessions where retired net makers taught anyone who wanted to learn.',
    kind: 'service',
    stage: 'evaluating',
    activity: 'neighbourhoods',
    starts: -1_050,
    ends: -640,
    budget: [
      ['staff', 'Session leaders', 11_500],
      ['materials', 'Twine, needles and frames', 2_300],
      ['events', 'Net loft hire', 4_200],
    ],
    milestones: [['Exhibition in the library', -660, -662]],
    partners: [['library', 'participant']],
    costs: [
      ...monthly('staff', 'Session leaders', -1_050, -640, 820),
      ...monthly('events', 'Net loft hire', -1_050, -640, 310),
      ['materials', 'Twine and needles', -1_030, 1_260],
      ['materials', 'Frames for the exhibition', -680, 790],
    ],
    purchases: [
      {
        title: 'A film about the net makers',
        need: 'A ten-minute film to show at the exhibition.',
        category: 'communications',
        estimate: 2_500,
        asked: -760,
        quotes: [],
        cancelled: [-742, 'The college’s film students made it for nothing.'],
      },
    ],
    closed: [
      -612,
      'Thirty-four people learned to make a net and nine still meet every Thursday without us, which was the point.',
    ],
  },
} as const satisfies Readonly<Record<string, DemoProject>>;

export type DemoProjectKey = keyof typeof demoProjects;

/** The indicators of impact.ts the projects report against, by name. */
export const indicators: Readonly<Record<string, string>> = {
  reached: 'People supported to get online',
  devices: 'Devices lent or given',
  learners: 'Learners who finish a course',
  learning: 'Learning delivered',
  sessions: 'Sessions that bring different groups together',
};

/** Costs that belong to no one project: what each came to in the last three financial years, latest first. */
export const sharedCosts: readonly (readonly [
  name: string,
  basis: 'all' | 'direct' | 'grants' | 'even',
  pounds: readonly number[],
])[] = [
  ['Grants team', 'grants', [71_400, 92_800, 88_500]],
  ['Finance and audit', 'all', [24_600, 31_900, 29_700]],
  ['Office and IT', 'all', [18_250, 23_400, 22_800]],
  ['Trustees and governance', 'even', [6_100, 8_300, 7_900]],
];

/** Help given to groups with grants. Each is used again and again, for different groups. */
export const demoSupport: readonly (readonly [kind: string, minutes: number, note: string])[] = [
  ['visit', 120, 'Saw a session and met three of the volunteers. They are short of storage.'],
  ['advice', 45, 'Talked through what a small charity needs in its reserves policy.'],
  ['review', 60, 'Comments on their draft budget for next year.'],
  ['introductions', 20, 'Put them in touch with a group that runs the same thing in Brantmoor.'],
  ['training', 150, 'Half a day on counting people and not attendances.'],
  ['advice', 30, 'How to word a job advert for a first paid role.'],
  ['visit', 90, 'Looked at the kitchen the grant paid for. All in use.'],
  ['review', 75, 'Read their safeguarding policy against the regulator’s guidance.'],
  ['introductions', 15, 'Passed on two people who offered to be a treasurer.'],
  ['training', 180, 'Bookkeeping for people who have never done it.'],
];
