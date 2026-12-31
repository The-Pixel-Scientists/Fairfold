// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Synthetic answers for the registers' pages (#394), typed by the contracts.

import { registerDefaults } from '@pixel-scientists/governance/contracts';
import type {
  Incident,
  IncidentList,
  Policy,
  PolicyList,
  PolicyVersion,
  Risk,
  RiskList,
  TrusteeAccessList,
} from '@pixel-scientists/governance/contracts';

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const TODAY = '2026-12-22';
const STAMP = '2026-12-01T09:00:00.000Z';
const pages = { total: 1, page: 1, pages: 1 };

export const choices = {
  people: [{ id: uuid(40), name: 'Priya Shah' }],
  boards: [{ id: uuid(41), name: 'Trustees' }],
  risks: [],
};

export const risk: Risk = {
  updatedAt: '2026-10-01T09:00:00.000Z',
  id: uuid(30),
  title: 'Our largest donor stops giving',
  category: 'Financial',
  owner: null,
  board: { id: uuid(41), name: 'Trustees' },
  likelihood: 4,
  impact: 4,
  score: 16,
  band: 'high',
  moved: 4,
  targetScore: 6,
  nextReviewOn: '2026-12-01',
  overdue: true,
  openTasks: 0,
  closedOn: null,
  settings: registerDefaults,
  today: TODAY,
  description: '',
  response: 'reduce',
  controls: '',
  targetLikelihood: 2,
  targetImpact: 3,
  identifiedOn: '2026-01-10',
  closedReason: '',
  ratings: [
    {
      id: uuid(31),
      on: '2026-09-01',
      likelihood: 4,
      impact: 4,
      score: 16,
      band: 'high',
      note: 'Their new strategy leaves us out.',
      by: 'Maeve Robson',
    },
  ],
};

export const riskList: RiskList = {
  today: TODAY,
  settings: registerDefaults,
  risks: [risk],
  ...pages,
  figures: {
    high: 1,
    medium: 0,
    low: 0,
    open: 1,
    closed: 0,
    overdue: 1,
    noOwner: 1,
    aboveTarget: 1,
  },
  grid: [{ likelihood: 4, impact: 4, count: 1 }],
  picture: [
    { on: '2026-11-30', high: 1, medium: 0, low: 0 },
    { on: TODAY, high: 1, medium: 0, low: 0 },
  ],
  levelsChangedOn: null,
  categories: ['Financial'],
  owners: [],
  boards: choices.boards,
};

const version = (number: number, change: Partial<PolicyVersion> = {}): PolicyVersion => ({
  id: uuid(50 + number),
  number,
  body: `The words of version ${String(number)}.`,
  file: null,
  changeNote: '',
  approvedOn: '2025-12-01',
  approvedBy: 'Maeve Robson',
  effectiveOn: '2025-12-01',
  decision: null,
  updatedAt: STAMP,
  ...change,
});

const [draft, inForce] = [
  version(2, { approvedOn: null, approvedBy: null, effectiveOn: null }),
  version(1),
];

export const policy: Policy = {
  updatedAt: '2026-10-01T09:00:00.000Z',
  id: uuid(50),
  title: 'Reserves',
  category: 'Finance',
  owner: null,
  board: null,
  inForce: { id: inForce.id, number: 1, approvedOn: '2025-12-01', effectiveOn: '2025-12-01' },
  coming: null,
  draft: 2,
  nextReviewOn: '2026-12-01',
  reviewDue: true,
  asked: 2,
  read: 1,
  retiredOn: null,
  today: TODAY,
  summary: 'How much we hold back.',
  reviewMonths: 12,
  staffRead: true,
  trusteesRead: false,
  versions: [draft, inForce],
  readers: [
    { membershipId: uuid(60), name: 'Tom Okafor', trustee: false, readAt: null },
    { membershipId: uuid(61), name: 'Priya Shah', trustee: false, readAt: STAMP },
  ],
};

export const policyList: PolicyList = {
  today: TODAY,
  policies: [policy],
  ...pages,
  figures: {
    current: 1,
    retired: 0,
    review: 1,
    draft: 1,
    noneInForce: 0,
    unread: 1,
    asked: 2,
    read: 1,
  },
  categories: ['Finance'],
};

export const incident: Incident = {
  updatedAt: '2026-10-01T09:00:00.000Z',
  id: uuid(70),
  title: 'A laptop was left on a train',
  kind: 'Loss of money or property',
  severity: 3,
  happenedOn: '2026-12-18',
  reportedOn: '2026-12-19',
  owner: null,
  told: 0,
  openTasks: 0,
  closedOn: null,
  settings: registerDefaults,
  today: TODAY,
  description: 'It was encrypted.',
  done: '',
  lessons: '',
  risk: null,
  notices: [],
};

export const incidentList: IncidentList = {
  today: TODAY,
  settings: registerDefaults,
  incidents: [incident],
  ...pages,
  figures: {
    open: 1,
    closed: 0,
    serious: 1,
    noOwner: 1,
    noLessons: 0,
    year: 1,
    yearBefore: 0,
    daysToClose: null,
  },
  months: [
    { month: '2026-11', count: 0, serious: 0 },
    { month: '2026-12', count: 1, serious: 1 },
  ],
  kinds: [{ kind: 'Loss of money or property', count: 1 }],
  allKinds: ['Loss of money or property'],
};

const seated = {
  boards: choices.boards,
  email: 'aileen@example.org',
  expiresAt: null,
  since: null,
  interests: 0,
  confirmedOn: null,
  confirmationDue: true,
};

export const trustees: TrusteeAccessList = {
  today: TODAY,
  people: [
    { ...seated, personId: uuid(80), name: 'Aileen Forsyth', accessId: null, status: 'none' },
    {
      ...seated,
      personId: uuid(81),
      name: 'Kofi Adjei',
      accessId: uuid(82),
      status: 'active',
      since: STAMP,
      interests: 1,
      confirmedOn: '2026-12-01',
      confirmationDue: false,
    },
  ],
};
