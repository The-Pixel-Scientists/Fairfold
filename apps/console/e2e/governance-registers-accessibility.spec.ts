// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the registers of risks, policies and incidents, trustees'
// access and a member's own pages (#394, ADR 0069), at desktop width, at
// 320 px wide and at 200% zoom (ADR 0006), and in the dark scheme, with the
// API's answers stubbed. In console-production they run under the production
// content security policy.

import type { Page } from '@playwright/test';

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import { consoleSession, stubApi } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const settings = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  likelihoodWords: ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'],
  impactWords: ['Very low', 'Low', 'Medium', 'High', 'Very high'],
  severityWords: ['Minor', 'Moderate', 'Serious', 'Critical'],
  mediumFrom: 6,
  highFrom: 12,
  riskCategories: [
    'Governance',
    'Financial',
    'Operational',
    'Legal and regulatory',
    'Reputation',
    'Safeguarding',
    'People',
    'Technology and data',
  ],
  policyCategories: [
    'Governance',
    'Finance',
    'Grant making',
    'People',
    'Safeguarding',
    'Data protection',
    'Health and safety',
  ],
  incidentKinds: [
    'Fraud or theft',
    'Data breach',
    'Health and safety',
    'Complaint',
    'Loss of money or property',
    'Service failure',
    'Other',
  ],
  riskReviewMonths: 3,
  policyReviewMonths: 12,
  interestsMonths: 12,
  reviewConflictRule: 'warn',
};

const TODAY = '2026-12-22';
const STAMP = '2026-12-01T09:00:00.000Z';
const pages = { total: 1, page: 1, pages: 1 };

const choices = {
  people: [{ id: uuid(40), name: 'Priya Shah' }],
  boards: [{ id: uuid(41), name: 'Trustees' }],
  risks: [],
};

const risk = {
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
  settings,
  today: TODAY,
  description: '',
  response: 'reduce',
  controls: '',
  updatedAt: '2026-10-01T09:00:00.000Z',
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

const riskList = {
  today: TODAY,
  settings,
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

const version = (number: number, change: object = {}) => ({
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

const policy = {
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
  updatedAt: '2026-10-01T09:00:00.000Z',
  staffRead: true,
  trusteesRead: false,
  versions: [draft, inForce],
  readers: [
    { membershipId: uuid(60), name: 'Tom Okafor', trustee: false, readAt: null },
    { membershipId: uuid(61), name: 'Priya Shah', trustee: false, readAt: STAMP },
  ],
};

const policyList = {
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

const incident = {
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
  settings,
  today: TODAY,
  description: 'It was encrypted.',
  done: '',
  updatedAt: '2026-10-01T09:00:00.000Z',
  lessons: '',
  risk: null,
  notices: [],
};

const incidentList = {
  today: TODAY,
  settings,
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

const trustees = {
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

const ok = (body: unknown) => ({ status: 200, body });
const history = ok({ events: [], next: null });
const library = {
  id: policy.id,
  title: policy.title,
  summary: policy.summary,
  category: policy.category,
  versionId: inForce.id,
  number: 1,
  effectiveOn: '2025-12-01',
  asked: true,
  readAt: null,
};

const permissions = [
  'governance.records.read',
  'governance.risks.manage',
  'governance.policies.read',
  'governance.policies.manage',
  'governance.incidents.read',
  'governance.incidents.manage',
  'governance.trustees.manage',
  'governance.interests.declare',
  'governance.settings.manage',
];

const stub = (page: Page) =>
  stubApi(page, {
    'GET /auth/session': ok(consoleSession({ permissions, modules: ['grants', 'governance'] })),
    'GET /console/board-risks': ok(riskList),
    'GET /console/board-risk-choices': ok(choices),
    [`GET /console/board-risks/${risk.id}`]: ok(risk),
    [`GET /console/board-risks/${risk.id}/tasks`]: ok({ tasks: [] }),
    [`GET /console/board-risks/${risk.id}/history`]: history,
    'GET /console/policies': ok(policyList),
    'GET /console/policy-choices': ok(choices),
    [`GET /console/policies/${policy.id}`]: ok(policy),
    [`GET /console/policies/${policy.id}/decisions`]: ok({ decisions: [] }),
    [`GET /console/policies/${policy.id}/history`]: history,
    'GET /console/policy-library': ok({ policies: [library] }),
    [`GET /console/policy-library/${policy.id}`]: ok({
      ...library,
      body: 'We hold six months of running costs.',
      file: { id: uuid(62), name: 'reserves.pdf', bytes: 48_213 },
      changeNote: 'Raised from three months.',
    }),
    'GET /console/incidents': ok(incidentList),
    'GET /console/incident-choices': ok(choices),
    [`GET /console/incidents/${incident.id}`]: ok(incident),
    [`GET /console/incidents/${incident.id}/tasks`]: ok({ tasks: [] }),
    [`GET /console/incidents/${incident.id}/history`]: history,
    'GET /console/trustee-access': ok(trustees),
    'GET /console/own-interests': ok({
      today: TODAY,
      interests: [
        {
          id: uuid(90),
          nature: 'Trusteeship',
          summary: 'Trustee of the sailing club.',
          declaredOn: '2024-07-05',
          endedOn: null,
          organisationName: null,
        },
      ],
      confirmedOn: '2025-12-07',
      dueOn: '2026-12-07',
    }),
    'GET /console/governance-settings': ok(settings),
  });

const at = (path: string, heading: string) => async (page: Page) => {
  await stub(page);
  await page.goto(`/northfield/governance${path}`);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expect(page.getByText(/^Loading/)).toHaveCount(0);
};

/** A page, then the dialog that one of its buttons opens. */
const dialog =
  (open: (page: Page) => Promise<void>, button: string | RegExp, name: string) =>
  async (page: Page) => {
    await open(page);
    await page.getByRole('button', { name: button }).first().click();
    await expect(page.getByRole('dialog', { name })).toBeVisible();
  };

const risks = at('/risks', 'Risks');
const oneRisk = at(`/risks/${risk.id}`, risk.title);
const onePolicy = at(`/policies/${policy.id}`, policy.title);
const incidents = at('/incidents', 'Incidents');

const states = [
  { name: 'the risks', open: risks },
  { name: 'the add a risk dialog', open: dialog(risks, 'Add a risk', 'Add a risk') },
  { name: 'a risk', open: oneRisk },
  {
    name: 'the review a risk dialog',
    open: dialog(oneRisk, 'Review this risk', 'Review this risk'),
  },
  { name: 'the policies', open: at('/policies', 'Policies') },
  { name: 'a policy', open: onePolicy },
  {
    name: 'the record an approval dialog',
    open: dialog(onePolicy, /approval/i, 'Record the approval of version 2'),
  },
  { name: 'the policies to read', open: at('/library', 'Policies to read') },
  { name: 'a policy to read', open: at(`/library/${policy.id}`, policy.title) },
  { name: 'the incidents', open: incidents },
  {
    name: 'the record an incident dialog',
    open: dialog(incidents, 'Record an incident', 'Record an incident'),
  },
  { name: 'an incident', open: at(`/incidents/${incident.id}`, incident.title) },
  { name: 'trustee access', open: at('/trustees', 'Trustee access') },
  { name: 'a member’s own interests', open: at('/my-interests', 'My interests') },
  { name: 'the register settings', open: at('/settings', 'Register settings') },
];

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });

    for (const state of states) {
      test(`@a11y the registers: ${state.name} has no axe violations`, async ({ page }) => {
        await state.open(page);
        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
