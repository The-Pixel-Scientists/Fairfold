// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A small charity's bids, for the screen tests here and the accessibility
// checks in e2e/finder-api.ts. Every funder, bid and person is made up. Each
// answer has the shape of its contract, which the compiler checks.

import type {
  Answer,
  AnswerSummary,
  Bid,
  BidSummary,
  Board,
  Choice,
  Figures,
  FinderSettings,
  FitQuestion,
  Fund,
  FundSummary,
  Funder,
  FunderSummary,
  Material,
  Overview,
  Stage,
  SuggestionList,
  Tally,
} from '@pixel-scientists/finder/contracts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The member the test session belongs to. */
export const ME = '0b8f7c1e-7a3d-4c55-9a52-2f6f1a9d4e10';
export const AT = '/console/bid-manager';
export const ids = {
  bid: uuid(1),
  sent: uuid(2),
  won: uuid(3),
  funder: uuid(10),
  other: uuid(11),
  fund: uuid(20),
  answer: uuid(30),
  version: uuid(31),
  question: uuid(40),
  blank: uuid(41),
  writer: uuid(50),
  planning: uuid(60),
  writing: uuid(61),
  sentStage: uuid(62),
  wonStage: uuid(63),
  lostStage: uuid(64),
  droppedStage: uuid(65),
  open: uuid(70),
} as const;

const STAMP = '2026-11-03T09:00:00.000Z';
const currency = 'GBP';
const me = { id: ME, name: 'Ada Example' };
const writer = { id: ids.writer, name: 'Mary Somerville' };
const funderName = { id: ids.funder, name: 'Merrowdale Trust' };
const fundName = { id: ids.fund, name: 'People First programme' };
const pay = { id: uuid(80), name: 'Staff pay' };
const need = { id: uuid(81), name: 'The need' };
const fit = { id: uuid(82), name: 'Strong fit with their aims' };

const stage = (id: string, name: string, kind: Stage['kind'], bids: number): Stage => ({
  id,
  name,
  kind,
  bids,
  archived: false,
  updatedAt: STAMP,
});
export const stages: Stage[] = [
  stage(ids.planning, 'Planning', 'preparing', 0),
  stage(ids.writing, 'Writing', 'preparing', 1),
  stage(ids.sentStage, 'Sent', 'sent', 1),
  stage(ids.wonStage, 'Won', 'won', 1),
  stage(ids.lostStage, 'Not successful', 'lost', 0),
  stage(ids.droppedStage, 'Decided not to send', 'dropped', 0),
];
const label = (id: string) => {
  const found = stages.find((each) => each.id === id);
  if (found === undefined) throw new Error('There is no such stage in the fixtures.');
  return { id: found.id, name: found.name, kind: found.kind };
};

export const bidSummary: BidSummary = {
  id: ids.bid,
  title: 'Drop-ins in the villages',
  funder: funderName,
  fund: fundName,
  stage: label(ids.writing),
  owner: me,
  currency,
  askedMinor: 2_400_000,
  awardedMinor: null,
  deadlineOn: '2026-12-31',
  expectedOn: null,
  sentOn: null,
  decidedOn: null,
  daysLeft: 9,
};
export const sentSummary: BidSummary = {
  ...bidSummary,
  id: ids.sent,
  title: 'Tools for the mending bench',
  stage: label(ids.sentStage),
  owner: writer,
  askedMinor: 455_000,
  expectedOn: '2027-01-20',
  sentOn: '2026-11-20',
  daysLeft: null,
};
const wonSummary: BidSummary = {
  ...sentSummary,
  id: ids.won,
  title: 'Laptops for families',
  stage: label(ids.wonStage),
  fund: null,
  askedMinor: 1_000_000,
  awardedMinor: 800_000,
  sentOn: '2026-05-01',
  decidedOn: '2026-07-10',
};

export const bid: Bid = {
  ...bidSummary,
  updatedAt: '2026-10-01T09:00:00.000Z',
  summary: 'A tutor to run a weekly drop-in where there is no library.',
  startsOn: '2027-04-01',
  endsOn: '2029-03-31',
  createdAt: STAMP,
  questions: [
    {
      id: ids.question,
      question: 'What is the need for this work?',
      limit: { kind: 'words', count: 5 },
      answer: 'One household in five has no computer.',
      ready: false,
      updatedAt: '2026-06-01T09:00:00.000Z',
      from: {
        id: ids.answer,
        name: 'Why people here are offline',
        versionId: ids.version,
        version: 1,
        newer: true,
      },
    },
    {
      id: ids.blank,
      question: 'Who are you?',
      limit: null,
      answer: null,
      ready: false,
      updatedAt: '2026-06-01T09:00:00.000Z',
      from: null,
    },
  ],
  questionsUpdatedAt: '2026-06-02T09:00:00.000Z',
  budgetUpdatedAt: '2026-06-03T09:00:00.000Z',
  budget: [
    { heading: pay, what: 'Tutor', year: 1, paidBy: 'funder', amountMinor: 1_100_000 },
    { heading: pay, what: 'Tutor', year: 2, paidBy: 'funder', amountMinor: 1_200_000 },
    { heading: null, what: 'Halls', year: 1, paidBy: 'us', amountMinor: 60_000 },
  ],
  signOff: { state: 'needed', required: true, latest: null, canDecide: false, canWithdraw: false },
  gaps: ['questions_not_ready', 'answer_too_long', 'budget_differs', 'sign_off'],
  reason: null,
  feedback: null,
  learned: null,
  reports: [],
  files: [],
  notes: [
    { id: uuid(90), body: 'They will fund a post, but not a van.', by: writer.name, at: STAMP },
  ],
};
/** The same bid, put forward by a colleague and waiting for the reader. */
export const waitingBid: Bid = {
  ...bid,
  gaps: ['sign_off'],
  signOff: {
    state: 'waiting',
    required: true,
    latest: {
      askedBy: writer,
      askedAt: STAMP,
      askedMinor: 2_400_000,
      approvals: 0,
      approvalsNeeded: 1,
      signedOffBy: [],
      closedAt: null,
    },
    canDecide: true,
    canWithdraw: false,
  },
};
export const wonBid: Bid = {
  ...bid,
  ...wonSummary,
  gaps: [],
  signOff: {
    state: 'not_needed',
    required: false,
    latest: null,
    canDecide: false,
    canWithdraw: false,
  },
  reason: fit,
  feedback: 'They liked that young people run it.',
  learned: 'Ring them first.',
  reports: [
    {
      id: uuid(91),
      updatedAt: '2026-10-01T09:00:00.000Z',
      name: 'First six months',
      dueOn: '2027-01-31',
      sentOn: null,
      daysLeft: 40,
    },
    {
      id: uuid(92),
      updatedAt: '2026-10-01T09:00:00.000Z',
      name: 'Start-up report',
      dueOn: '2026-09-01',
      sentOn: '2026-08-28',
      daysLeft: null,
    },
  ],
};

export const board: Board = {
  currency,
  missingRates: [],
  columns: [
    { stage: label(ids.planning), total: 0, askedMinor: 0, bids: [] },
    { stage: label(ids.writing), total: 1, askedMinor: 2_400_000, bids: [bidSummary] },
    { stage: label(ids.sentStage), total: 1, askedMinor: 455_000, bids: [sentSummary] },
  ],
};

export const fundSummary: FundSummary = {
  id: ids.fund,
  funder: funderName,
  name: fundName.name,
  currency,
  smallestMinor: 1_000_000,
  largestMinor: 3_000_000,
  opensOn: '2026-10-01',
  closesOn: '2026-12-31',
  decisionOn: '2027-02-15',
  state: 'closing',
  archived: false,
  fit: { score: 75, ruledOut: false, decision: 'bid', at: STAMP },
  openBids: 1,
};
export const fitQuestions: FitQuestion[] = [
  {
    id: uuid(100),
    question: 'Are we the kind of organisation they fund?',
    guidance: 'Size, status and place.',
    weight: 3,
    must: true,
    archived: false,
    updatedAt: STAMP,
  },
  {
    id: uuid(101),
    question: 'Can we do it well with what we have?',
    guidance: null,
    weight: 1,
    must: false,
    archived: false,
    updatedAt: STAMP,
  },
];
export const fund: Fund = {
  ...fundSummary,
  updatedAt: STAMP,
  about: 'Pays for people, not things.',
  link: 'https://merrowdale.example/people-first',
  checks: [
    {
      id: uuid(102),
      score: 75,
      ruledOut: false,
      decision: 'bid',
      at: STAMP,
      by: writer.name,
      note: null,
      answers: fitQuestions.map(({ id, question, weight, must }, at) => ({
        questionId: id,
        question,
        weight,
        must,
        answer: at === 0 ? 'yes' : 'no',
        note: at === 0 ? 'A small charity in the right place.' : null,
      })),
    },
  ],
  bids: [bidSummary],
};

export const funderSummary: FunderSummary = {
  ...funderName,
  owner: writer,
  archived: false,
  openFunds: 1,
  openBids: 2,
  won: 1,
  lost: 0,
  wonMinor: 800_000,
};
export const funder: Funder = {
  ...funderSummary,
  updatedAt: '2026-10-01T09:00:00.000Z',
  currency,
  missingRates: [],
  website: 'https://merrowdale.example',
  about: 'Likes a phone call before a bid.',
  openFunderId: ids.open,
  organisation: { id: uuid(112), name: 'Merrowdale Trust' },
  contacts: [
    {
      id: uuid(110),
      personId: uuid(111),
      name: 'Grace Example',
      role: 'Grants officer',
      isMain: true,
      updatedAt: STAMP,
    },
  ],
  funds: [fundSummary],
  bids: [bidSummary, sentSummary],
};

export const answerSummary: AnswerSummary = {
  id: ids.answer,
  title: 'Why people here are offline',
  topic: need,
  words: 7,
  reviewOn: '2026-12-01',
  reviewDue: true,
  archived: false,
  usedIn: 1,
  writtenAt: STAMP,
};
export const answer: Answer = {
  ...answerSummary,
  updatedAt: '2026-10-01T09:00:00.000Z',
  versions: [
    {
      id: uuid(32),
      number: 2,
      body: 'One household in five has no computer.',
      by: me.name,
      at: STAMP,
    },
    {
      id: ids.version,
      number: 1,
      body: 'Many people have no computer.',
      by: writer.name,
      at: STAMP,
    },
  ],
  bids: [{ id: ids.bid, name: bidSummary.title, version: 1 }],
};
export const material: Material = {
  answers: [
    {
      versionId: ids.version,
      title: answer.title,
      topic: need.name,
      body: 'One household in five has no computer at home.',
      reviewDue: true,
    },
  ],
  profile: [{ label: 'What you do', text: 'We get people online.' }],
};

const tally: Tally = {
  sent: 4,
  won: 2,
  lost: 1,
  winRate: 67,
  askedMinor: 4_000_000,
  wonMinor: 1_800_000,
};
export const noBids: Tally = {
  sent: 0,
  won: 0,
  lost: 0,
  winRate: null,
  askedMinor: 0,
  wonMinor: 0,
};
export const overview: Overview = {
  setUp: true,
  currency,
  missingRates: [],
  todo: {
    items: [
      { kind: 'sign_off', id: ids.bid, name: bid.title, funder: funderName.name, on: '2026-12-31' },
      {
        kind: 'fund_closing',
        id: ids.fund,
        name: fundName.name,
        funder: funderName.name,
        on: '2026-12-31',
      },
      { kind: 'answer_review', id: ids.answer, name: answer.title, funder: null, on: '2026-12-01' },
    ],
    counts: {
      sign_off: 1,
      bid_late: 0,
      report_late: 0,
      bid_due: 0,
      report_due: 0,
      answer_overdue: 0,
      fund_closing: 1,
      answer_review: 1,
    },
  },
  stages: board.columns.map(({ stage: at, total, askedMinor }) => ({
    stage: at,
    bids: total,
    askedMinor,
  })),
  thisYear: { name: '2026/27', ...tally },
  lastYear: { name: '2025/26', ...tally, won: 1, lost: 1, winRate: 50 },
  waitingMinor: 455_000,
  waiting: 1,
};
/** The first page before anybody has set the tool up. */
export const blankOverview: Overview = {
  ...overview,
  setUp: false,
  todo: {
    items: [],
    counts: { ...overview.todo.counts, sign_off: 0, fund_closing: 0, answer_review: 0 },
  },
  stages: [],
  thisYear: { name: '2026/27', ...noBids },
  lastYear: { name: '2025/26', ...noBids },
  waitingMinor: 0,
  waiting: 0,
};
export const figures: Figures = {
  currency,
  from: 2025,
  to: 2026,
  years: [
    { year: 2025, name: '2025/26', ...tally, won: 1, lost: 1, winRate: 50, wonMinor: 600_000 },
    { year: 2026, name: '2026/27', ...tally },
  ],
  total: { ...tally, sent: 8, won: 3, lost: 2, winRate: 60, wonMinor: 2_400_000 },
  daysToHear: 70,
  by: 'funder',
  rows: [
    { ...funderName, ...tally },
    { id: ids.other, name: 'Loomsby Mill Trust', ...tally, won: 0, winRate: 0, wonMinor: 0 },
  ],
  missingRates: ['EUR'],
};

export const choices: Choice[] = [
  { ...need, list: 'answer_topic', archived: false, updatedAt: STAMP },
  { ...fit, list: 'result_reason', archived: false, updatedAt: STAMP },
  { ...pay, list: 'budget_heading', archived: false, updatedAt: STAMP },
];
export const settings: FinderSettings = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  signOff: 'over',
  signOffOverMinor: 500_000,
  closingDays: 30,
  reportDays: 30,
  lookingFor: ['digital', 'laptops'],
  lookingIn: ['E12000001'],
  remindDays: 14,
  remindAgainDays: 3,
  currency,
};
export const suggestions: SuggestionList = {
  mapOn: true,
  lookingFor: settings.lookingFor,
  lookingIn: ['North East'],
  since: '2022-12-01',
  currency,
  suggestions: [
    {
      openFunderId: ids.open,
      name: funderName.name,
      grants: 24,
      averageMinor: 1_250_000,
      lastAwardedOn: '2026-05-12',
      funderId: ids.funder,
    },
    {
      openFunderId: uuid(71),
      name: 'The Oddfield Bequest',
      grants: 2,
      averageMinor: 300_000,
      lastAwardedOn: '2025-02-01',
      funderId: null,
    },
  ],
};

const ok = (body: unknown) => ({ status: 200, body });
const list = (items: readonly unknown[]) => ({ items, total: items.length, nextCursor: null });
const quiet = ok({ events: [], nextCursor: null });

/** An answer for every read the screens make, keyed by request without its query. */
export const reads: Readonly<Record<string, { status: number; body: unknown }>> = {
  [`GET ${AT}`]: ok(overview),
  [`GET ${AT}/bids`]: ok(list([bidSummary, sentSummary])),
  [`GET ${AT}/bids/${ids.bid}`]: ok(bid),
  [`GET ${AT}/bids/${ids.won}`]: ok(wonBid),
  [`GET ${AT}/bids/${ids.bid}/history`]: quiet,
  [`GET ${AT}/bids/${ids.bid}/tasks`]: ok({ tasks: [] }),
  [`GET ${AT}/bids/${ids.won}/tasks`]: ok({ tasks: [] }),
  [`GET ${AT}/board`]: ok(board),
  [`GET ${AT}/owners`]: ok({ owners: [me, writer] }),
  [`GET ${AT}/funders`]: ok({ ...list([funderSummary]), currency, missingRates: [] }),
  [`GET ${AT}/funders/${ids.funder}`]: ok(funder),
  [`GET ${AT}/funders/${ids.funder}/history`]: quiet,
  [`GET ${AT}/funder-names`]: ok({
    funders: [
      { ...funderName, funds: [fundName] },
      { id: ids.other, name: 'Loomsby Mill Trust', funds: [] },
    ],
  }),
  [`GET ${AT}/suggestions`]: ok(suggestions),
  [`GET ${AT}/funds`]: ok(list([fundSummary])),
  [`GET ${AT}/funds/${ids.fund}`]: ok(fund),
  [`GET ${AT}/funds/${ids.fund}/history`]: quiet,
  [`GET ${AT}/answers`]: ok(list([answerSummary])),
  [`GET ${AT}/answers/${ids.answer}`]: ok(answer),
  [`GET ${AT}/material`]: ok(material),
  [`GET ${AT}/figures`]: ok(figures),
  [`GET ${AT}/settings`]: ok(settings),
  [`GET ${AT}/stages`]: ok({ stages, updatedAt: STAMP }),
  [`GET ${AT}/fit-questions`]: ok({ questions: fitQuestions, updatedAt: STAMP }),
  [`GET ${AT}/choices`]: ok({ choices }),
};
