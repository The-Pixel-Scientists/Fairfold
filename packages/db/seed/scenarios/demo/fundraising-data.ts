// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the demo funder raises, written out: its own words and letters, its
// supporters' names, its campaigns, asks, pledges and legacies.
// fundraising.ts turns this into rows. A day is a number of days from the
// day the seed runs. Every person and organisation is invented.

import { fictionalPostcode } from '../../synthetic.ts';
import type { Organisation } from '../wave1/write.ts';

const word = (key: string, label: string) => ({ key, label, archived: false });

type Outcome = 'open' | 'won' | 'lost';
const askStage = (key: string, label: string, likelihood: number, outcome: Outcome = 'open') => ({
  ...word(key, label),
  outcome,
  likelihood,
});

const legacyStage = (key: string, label: string, outcome: 'open' | 'paid' | 'lost' = 'open') => ({
  ...word(key, label),
  outcome,
});

/** The words Fundraising ships with, and a few of the funder's own. */
export const demoFundraisingWords = {
  campaignKinds: [
    word('appeal', 'Appeal'),
    word('event', 'Event'),
    word('challenge', 'Challenge or sponsored event'),
    word('membership_drive', 'Friends of the foundation'),
    word('capital', 'Capital campaign'),
  ],
  askKinds: [
    word('trust', 'Trust or foundation'),
    word('company', 'Company'),
    word('major_donor', 'Major donor'),
    word('named_fund', 'New named fund'),
    word('statutory', 'Public body'),
  ],
  askStages: [
    askStage('research', 'Finding out', 10),
    askStage('contact', 'In touch', 20),
    askStage('preparing', 'Preparing the ask', 30),
    askStage('asked', 'Asked', 40),
    askStage('talking', 'Talking it through', 60),
    askStage('won', 'Said yes', 100, 'won'),
    askStage('lost', 'Said no', 0, 'lost'),
    askStage('dropped', 'Not going ahead', 0, 'lost'),
  ],
  legacyStages: [
    legacyStage('told', 'Told about it'),
    legacyStage('confirmed', 'Will seen'),
    legacyStage('administering', 'Estate being settled'),
    legacyStage('part_paid', 'Part paid'),
    legacyStage('paid', 'Paid in full', 'paid'),
    legacyStage('nothing', 'Nothing to come', 'lost'),
  ],
  methods: [
    word('transfer', 'Bank transfer'),
    word('standing_order', 'Standing order'),
    word('cheque', 'Cheque'),
    word('cash', 'Cash'),
    word('card', 'Card on our website'),
    word('direct_debit', 'Direct Debit'),
    word('platform', 'Online giving page'),
    word('charity_account', 'Charity account or voucher'),
    { ...word('tin', 'Collection tin'), arrives: 'together' },
  ],
} as const;

/** Donors are emailed Fairfold's own receipt, and somebody still thanks them. */
export const demoReceipts = { templateKey: null, thanks: false };

/** Cash and the tins are claimed on with no declaration. A tin is many people's coins. */
export const demoSmallDonations = { on: true, methods: ['cash', 'tin'], collections: ['tin'] };

export const CHARITY = 'Hollinsea Community Foundation';

const letter = (key: string, name: string, subject: string, body: string) => ({
  key,
  name,
  subject,
  body,
});

export const demoLetters = [
  letter(
    'thank_you',
    'Thank you',
    'Thank you for your gift',
    'Dear {{greeting}},\n\nThank you for giving {{amount}} to {{organisation}}.\n\n{{gifts}}\n\nIt goes to the groups that keep the coast going. If you would like to see where, come to the open evening in the summer.\n\nYours sincerely,\n\nCallum Armstrong\n{{organisation}}',
  ),
  letter(
    'friends',
    'Friends, once a year',
    'A year of your support',
    'Dear {{greeting}},\n\nYou have given {{amount}} as a friend of {{organisation}} since we last wrote.\n\n{{gifts}}\n\nMoney that comes in every month is what lets us promise a group three years and not one. Thank you.\n\nYours sincerely,\n\nCallum Armstrong\n{{organisation}}',
  ),
  letter(
    'in_memory',
    'In memory, or a legacy',
    'Thank you',
    'Dear {{greeting}},\n\nWe have received {{amount}}, and we are very grateful for it. Please accept our sympathy, and our thanks for thinking of {{organisation}} at this time.\n\nYours sincerely,\n\nCallum Armstrong\n{{organisation}}',
  ),
] as const;

/** HMRC's model wording, as Fundraising ships it. */
export const demoGiftAid = {
  charityName: CHARITY,
  wordingOne:
    'I want to Gift Aid this donation to {{charity}}.\n\nI am a UK taxpayer and understand that if I pay less Income Tax and/or Capital Gains Tax in the current tax year than the amount of Gift Aid claimed on all my donations it is my responsibility to pay any difference.',
  wordingAll:
    'I want to Gift Aid this donation and any donations I make in the future or have made in the past 4 years to {{charity}}.\n\nI am a UK taxpayer and understand that if I pay less Income Tax and/or Capital Gains Tax than the amount of Gift Aid claimed on all my donations in that tax year it is my responsibility to pay any difference.',
} as const;

/** The shared consent purpose that covers news and appeals (ADR 0033). */
export const SUPPORTER_PURPOSE = {
  key: 'supporter_news',
  label: 'News for supporters',
  description: 'What gifts have paid for, and our appeals',
  archived: false,
} as const;

export const demoReminders = { thankDays: 14, warnDays: 30, lateDays: 7, lapseMonths: 18 } as const;

export const givenNames: readonly (readonly [title: string, name: string])[] = [
  ['Mrs', 'Margaret'],
  ['Mr', 'Kenneth'],
  ['Mrs', 'Doreen'],
  ['Mr', 'Alan'],
  ['Ms', 'Sheila'],
  ['Mr', 'Brian'],
  ['Mrs', 'Maureen'],
  ['Mr', 'Derek'],
  ['Mrs', 'Jean'],
  ['Mr', 'Norman'],
  ['Mrs', 'Pauline'],
  ['Mr', 'Keith'],
  ['Miss', 'Eileen'],
  ['Mr', 'Graham'],
  ['Ms', 'Christine'],
  ['Dr', 'Nasreen'],
  ['Mr', 'Trevor'],
  ['Mrs', 'Linda'],
  ['Mr', 'Prakash'],
  ['Ms', 'Susan'],
  ['Mr', 'Philip'],
  ['Dr', 'Hilary'],
  ['Mr', 'Colin'],
  ['Mrs', 'Joyce'],
  ['Mr', 'Andrzej'],
  ['Ms', 'Valerie'],
  ['Mr', 'Winston'],
  ['Ms', 'Siobhan'],
  ['Mr', 'Malcolm'],
  ['Miss', 'Folasade'],
];

export const familyNames = [
  'Hepple',
  'Ridley',
  'Dodds',
  'Storey',
  'Nixon',
  'Hedley',
  'Younger',
  'Tait',
  'Fenwick',
  'Rahman',
  'Liddell',
  'Wardle',
  'Hogg',
  'Bewick',
  'Okafor',
  'Stobbs',
  'Pattison',
  'Lamb',
  'Forster',
  'Banerjee',
  'Kirkup',
  'Rowell',
  'Telfer',
  'Heron',
  'Mazur',
  'Proudlock',
  'Hennessy',
  'Rutter',
  'Baptiste',
  'Swinburne',
  'Dunn',
] as const;

export const streets = [
  'Slipway Row',
  'Harbour View',
  'Chapel Bank',
  'Lifeboat Terrace',
  'Marram Close',
  'Pit Row',
  'Signal Street',
  'Beacon Road',
  'Fellgate Lane',
] as const;

export const towns = [
  'Hollinsea',
  'Brantmoor',
  'Coldwell Staithes',
  'Low Fellgate',
  'Kettlewick',
  'Edderby Colliery',
] as const;

const organisation = (
  name: string,
  legalForm: string,
  addressLine1: string,
  town: (typeof towns)[number],
  postcode: number,
): Organisation => ({
  name,
  legalForm,
  addressLine1,
  town,
  postcode: fictionalPostcode(postcode),
});

/** The trusts and companies that give, or are asked to. */
export const givers = {
  marram: organisation(
    'The Marram Trust',
    'registered_charity',
    '2 Customs House',
    'Hollinsea',
    21_010,
  ),
  brewery: organisation(
    'Brant and Daughters Brewery',
    'other',
    'The Maltings',
    'Brantmoor',
    21_020,
  ),
  building: organisation(
    'Staithes Building Society',
    'community_benefit_society',
    '14 Market Place',
    'Coldwell Staithes',
    21_030,
  ),
  pilot: organisation(
    'Pilot Cutter Marine Insurance',
    'other',
    'Lookout House',
    'Hollinsea',
    21_040,
  ),
  rotary: organisation(
    'Coldwell and Staithes Rotary',
    'unincorporated_group',
    '8 Lifeboat Terrace',
    'Coldwell Staithes',
    21_050,
  ),
  lodge: organisation(
    'Edderby Miners Welfare Lodge',
    'unincorporated_group',
    'Welfare Hall, Pit Row',
    'Edderby Colliery',
    21_060,
  ),
  ferries: organisation('Low Fellgate Ferries', 'other', 'Pier 2', 'Low Fellgate', 21_070),
  sandwith: organisation(
    'The Sandwith Family Settlement',
    'registered_charity',
    'Care of Rutter and Lamb, 3 Signal Street',
    'Hollinsea',
    21_080,
  ),
  council: organisation(
    'Hollinsea Bay Town Council',
    'public_body',
    'Town Hall',
    'Hollinsea',
    21_090,
  ),
  solicitors: organisation(
    'Rutter and Lamb Solicitors',
    'other',
    '3 Signal Street',
    'Hollinsea',
    21_100,
  ),
} as const;

export type Giver = keyof typeof givers;

/** Who already gives through a fund, by the fund's name (funds.ts). */
export const fundDonors = {
  shipwrights: 'Fellgate Young People’s Fund',
  tideline: 'Tideline Digital Skills Fund',
  wind: 'Clean Coast Fund',
  tolsgarth: 'Tolsgarth Family Fund',
} as const;

export type Donor = Giver | keyof typeof fundDonors;

export interface DemoCampaign {
  readonly name: string;
  readonly kind: (typeof demoFundraisingWords)['campaignKinds'][number]['key'];
  readonly inside?: string;
  readonly summary: string;
  readonly starts: number;
  readonly ends?: number;
  readonly target?: number;
  /** The fund its gifts go to, by its name. */
  readonly fund?: string;
  readonly closed?: readonly [days: number, note: string];
  /** Gifts from people: how many, and the days they come in between. */
  readonly gifts?: readonly [count: number, from: number, to: number];
  /** How they mostly give. */
  readonly method?: (typeof demoFundraisingWords)['methods'][number]['key'];
}

export const demoCampaigns = {
  friends: {
    name: 'Friends of the foundation',
    kind: 'membership_drive',
    summary:
      'People who give every month. It pays for the small grants that nobody else will fund, and we can plan on it.',
    starts: -1_150,
    fund: 'General fund',
  },
  winter: {
    name: 'Warm Winter',
    kind: 'appeal',
    summary:
      'Heating, hot meals and somewhere to sit with other people, through the halls and food banks we already fund.',
    starts: -62,
    ends: 46,
    target: 18_000,
    fund: 'Neighbourhood grants reserve',
  },
  winterLetter: {
    name: 'Warm Winter letter',
    kind: 'appeal',
    inside: 'winter',
    summary: 'Posted to everyone who has given in the last three years.',
    starts: -55,
    ends: 20,
    target: 7_500,
    fund: 'Neighbourhood grants reserve',
    gifts: [74, -50, -1],
    method: 'cheque',
  },
  winterOnline: {
    name: 'Warm Winter online',
    kind: 'appeal',
    inside: 'winter',
    summary: 'The giving page, shared by the groups themselves.',
    starts: -48,
    ends: 46,
    target: 6_000,
    fund: 'Neighbourhood grants reserve',
    gifts: [66, -47, -4],
    method: 'platform',
  },
  boathouse: {
    name: 'Fit out the boathouse',
    kind: 'capital',
    summary:
      'A workshop on the harbour that any group on the coast can book by the day. The building is ours. It needs a floor, wiring, windows and an accessible toilet.',
    starts: -200,
    ends: 160,
    target: 84_000,
    fund: 'General fund',
    gifts: [31, -190, -8],
  },
  swim: {
    name: 'Harbour Swim',
    kind: 'challenge',
    summary: 'A mile from the old pier to the lifeboat slip, sponsored by friends and family.',
    starts: -210,
    ends: -128,
    target: 4_500,
    fund: 'General fund',
    gifts: [58, -190, -120],
    method: 'platform',
  },
  lastWinter: {
    name: 'Warm Winter, last year',
    kind: 'appeal',
    summary: 'The first year we ran the appeal with the halls.',
    starts: -424,
    ends: -318,
    target: 14_000,
    fund: 'Neighbourhood grants reserve',
    gifts: [118, -420, -315],
    closed: [
      -300,
      'It passed its target in the last week, helped by the building society. The letter brought in more than the giving page, so it goes out a fortnight earlier next time.',
    ],
  },
  swimLastYear: {
    name: 'Harbour Swim, last year',
    kind: 'challenge',
    summary: 'The second swim, with 84 swimmers.',
    starts: -575,
    ends: -490,
    target: 5_000,
    fund: 'General fund',
    gifts: [52, -555, -485],
    method: 'platform',
    closed: [-470, 'Short of its target: two teams dropped out when the date moved.'],
  },
} as const satisfies Readonly<Record<string, DemoCampaign>>;

export type CampaignKey = keyof typeof demoCampaigns;

export interface DemoAsk {
  readonly from: Donor;
  readonly name: string;
  readonly kind: (typeof demoFundraisingWords)['askKinds'][number]['key'];
  readonly stage: (typeof demoFundraisingWords)['askStages'][number]['key'];
  /** The day it reached that stage. */
  readonly since: number;
  readonly opened: number;
  readonly pounds?: number;
  readonly likelihood: number;
  readonly decides?: number;
  readonly next?: readonly [step: string, days: number];
  readonly campaign?: CampaignKey;
  readonly fund?: string;
  readonly note?: string;
  /** What came in for it. */
  readonly paid?: readonly (readonly [days: number, pounds: number, restriction?: string])[];
}

export const demoAsks: readonly DemoAsk[] = [
  {
    from: 'tideline',
    name: 'Two more years of digital skills',
    kind: 'trust',
    stage: 'talking',
    since: -16,
    opened: -84,
    pounds: 60_000,
    likelihood: 70,
    decides: 24,
    next: ['Send the figures from the hub’s second year', 6],
    fund: 'Tideline Digital Skills Fund',
    note: 'They want to know who runs the hub after June before they put it to their trustees. Hannah is drafting two paragraphs.',
  },
  {
    from: 'marram',
    name: 'Boathouse fit-out',
    kind: 'trust',
    stage: 'asked',
    since: -40,
    opened: -110,
    pounds: 25_000,
    likelihood: 40,
    decides: 19,
    next: ['Ring to check the bid arrived', -4],
    campaign: 'boathouse',
    note: 'Their limit is £25,000. They fund buildings only where other money is already in.',
  },
  {
    from: 'pilot',
    name: 'Sponsor the Harbour Swim',
    kind: 'company',
    stage: 'preparing',
    since: -9,
    opened: -30,
    pounds: 5_000,
    likelihood: 50,
    decides: 70,
    next: ['Draft what they would get for it', 9],
  },
  {
    from: 'building',
    name: 'Match the Warm Winter appeal',
    kind: 'company',
    stage: 'talking',
    since: -12,
    opened: -45,
    pounds: 10_000,
    likelihood: 75,
    decides: 12,
    next: ['Agree the wording for the branches', 2],
    campaign: 'winter',
  },
  {
    from: 'ferries',
    name: 'A penny on every crossing',
    kind: 'company',
    stage: 'contact',
    since: -21,
    opened: -26,
    pounds: 3_500,
    likelihood: 20,
    next: ['Meet their operations manager', 15],
  },
  {
    from: 'sandwith',
    name: 'A named fund for young musicians',
    kind: 'named_fund',
    stage: 'research',
    since: -18,
    opened: -18,
    pounds: 40_000,
    likelihood: 10,
    next: ['Ask the solicitor what the settlement allows', 20],
  },
  {
    from: 'council',
    name: 'Town improvement money for the boathouse',
    kind: 'statutory',
    stage: 'asked',
    since: -58,
    opened: -95,
    pounds: 12_000,
    likelihood: 45,
    decides: -6,
    next: ['Chase the clerk for the committee’s answer', -2],
    campaign: 'boathouse',
  },
  {
    from: 'wind',
    name: 'Clean Coast Fund, next three years',
    kind: 'company',
    stage: 'contact',
    since: -33,
    opened: -33,
    pounds: 90_000,
    likelihood: 35,
    decides: 210,
    next: ['Invite them to the February beach clean', 27],
    fund: 'Clean Coast Fund',
  },
  {
    from: 'brewery',
    name: 'Boathouse floor and windows',
    kind: 'company',
    stage: 'won',
    since: -72,
    opened: -160,
    pounds: 15_000,
    likelihood: 100,
    campaign: 'boathouse',
    paid: [[-61, 15_000, 'For the floor and the harbour-side windows.']],
  },
  {
    from: 'tolsgarth',
    name: 'Tolsgarth Family Fund, added to',
    kind: 'named_fund',
    stage: 'won',
    since: -196,
    opened: -260,
    pounds: 25_000,
    likelihood: 100,
    fund: 'Tolsgarth Family Fund',
    paid: [[-190, 25_000, 'To add to the capital of the family’s fund.']],
  },
  {
    from: 'shipwrights',
    name: 'Fellgate Young People’s Fund, renewed',
    kind: 'named_fund',
    stage: 'won',
    since: -612,
    opened: -700,
    pounds: 45_000,
    likelihood: 100,
    fund: 'Fellgate Young People’s Fund',
    paid: [[-600, 45_000, 'For groups run for or by people under 25, for three years.']],
  },
  {
    from: 'building',
    name: 'Last year’s Warm Winter',
    kind: 'company',
    stage: 'won',
    since: -352,
    opened: -400,
    pounds: 7_500,
    likelihood: 100,
    campaign: 'lastWinter',
    paid: [[-344, 7_500]],
  },
  {
    from: 'pilot',
    name: 'Lifejackets for the swim',
    kind: 'company',
    stage: 'lost',
    since: -260,
    opened: -300,
    pounds: 2_000,
    likelihood: 0,
    note: 'They had already chosen their charity for the year. They said to come back in January.',
  },
  {
    from: 'marram',
    name: 'Volunteer training',
    kind: 'trust',
    stage: 'dropped',
    since: -410,
    opened: -455,
    pounds: 8_000,
    likelihood: 0,
    note: 'Our own costs, which they do not fund.',
  },
];

export interface DemoPledge {
  /** A trust or company, or the number of a supporter. */
  readonly from: Donor | number;
  readonly campaign: CampaignKey;
  readonly made: number;
  readonly dates: readonly (readonly [days: number, pounds: number])[];
  /** What has come in, in the same order. */
  readonly paid: readonly (readonly [days: number, pounds: number])[];
  readonly note?: string;
  readonly stopped?: readonly [days: number, reason: string];
}

export const demoPledges: readonly DemoPledge[] = [
  {
    from: 'lodge',
    campaign: 'boathouse',
    made: -150,
    dates: [
      [-120, 2_000],
      [-28, 2_000],
      [62, 2_000],
    ],
    paid: [[-118, 2_000]],
    note: 'Agreed at the lodge’s meeting. Their treasurer pays by cheque.',
  },
  {
    from: 'rotary',
    campaign: 'boathouse',
    made: -96,
    dates: [
      [-60, 1_500],
      [18, 1_500],
    ],
    paid: [[-58, 1_500]],
  },
  {
    from: 3,
    campaign: 'boathouse',
    made: -170,
    dates: [
      [-160, 1_000],
      [21, 1_000],
      [205, 1_000],
    ],
    paid: [[-159, 1_000]],
  },
  {
    from: 11,
    campaign: 'lastWinter',
    made: -400,
    dates: [[-360, 750]],
    paid: [[-357, 750]],
  },
  {
    from: 24,
    campaign: 'boathouse',
    made: -140,
    dates: [
      [-110, 500],
      [-20, 500],
    ],
    paid: [[-109, 500]],
    stopped: [-24, 'They have moved away and cannot pay the rest.'],
  },
];

export interface DemoLegacy {
  readonly estate: string;
  readonly share: 'residue' | 'sum' | 'item' | 'unknown';
  readonly stage: (typeof demoFundraisingWords)['legacyStages'][number]['key'];
  readonly told: number;
  readonly pounds?: number;
  readonly expected?: number;
  readonly fund?: string;
  readonly closed?: number;
  readonly note?: string;
  readonly paid?: readonly (readonly [days: number, pounds: number])[];
}

export const demoLegacies: readonly DemoLegacy[] = [
  {
    estate: 'Estate of Winifred Stobbs',
    share: 'residue',
    stage: 'part_paid',
    told: -412,
    pounds: 48_000,
    expected: 28,
    fund: 'General fund',
    note: 'A quarter of what is left after two smaller gifts. The house has been sold and the accounts are being drawn up.',
    paid: [[-96, 30_000]],
  },
  {
    estate: 'Estate of Harold Telfer',
    share: 'sum',
    stage: 'administering',
    told: -190,
    pounds: 5_000,
    expected: -11,
  },
  {
    estate: 'Estate of Ines Hennessy',
    share: 'unknown',
    stage: 'told',
    told: -25,
    note: 'Her nephew rang. No copy of the will yet.',
  },
  {
    estate: 'Estate of Robert Kirkup',
    share: 'item',
    stage: 'confirmed',
    told: -130,
    pounds: 3_200,
    expected: 95,
    note: 'A half share in a fishing boat, to be sold.',
  },
  {
    estate: 'Estate of Dorothea Lamb',
    share: 'sum',
    stage: 'paid',
    told: -690,
    pounds: 10_000,
    closed: -540,
    paid: [[-540, 10_000]],
  },
  {
    estate: 'Estate of George Swinburne',
    share: 'residue',
    stage: 'nothing',
    told: -520,
    closed: -330,
    note: 'Nothing was left once the debts were paid.',
  },
];
