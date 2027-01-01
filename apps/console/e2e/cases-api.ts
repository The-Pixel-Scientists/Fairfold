// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for Case Management's specs (ADR 0081): one open
// case with a little of everything on it, one referral nobody has decided
// about, a referral waiting in a form, and the settings. It keeps what the
// specs change. Answers are plain JSON in the shape of the contracts in
// modules/cases/src/contracts. Every person here is made up.

import type { Page } from '@playwright/test';

import { problem, stubSignedIn } from './auth-api.ts';
import type { Handler, Reply, SentRequest } from './auth-api.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const caseId = uuid(1);
export const referralId = uuid(2);
export const assessmentId = uuid(3);
export const responseId = uuid(4);
export const formId = uuid(5);
export const grantId = uuid(6);
export const SERVICE = { id: uuid(7), name: 'One-to-one support' };
const ADA = { id: uuid(8), name: 'Ada Lovelace' };
const GRACE = { id: uuid(9), name: 'Grace Hopper' };
const TEAM = { id: uuid(10), name: 'Support intake' };
export const outcomeId = uuid(11);
const goalId = uuid(12);
const STAMP = '2026-12-01T09:00:00.000Z';
const LATER = '2026-12-02T14:30:00.000Z';

export const CLIENT = 'Joan Sample';
export const REFERRED = 'Peter Example';
export const CASE_PAGE = `/northfield/cases/${caseId}`;

const ok = (body: unknown): Reply => ({ status: 200, body });
const created = (body: unknown): Reply => ({ status: 201, body });

const list = (entries: Record<string, string>) =>
  Object.entries(entries).map(([code, label]) => ({ code, label, inUse: true }));

const lists = {
  priorities: list({ normal: 'Normal', high: 'High' }),
  sources: list({ self: 'Asked for help themselves', council: 'Council', website: 'Website' }),
  contactKinds: list({ meeting: 'Meeting in person', phone: 'Phone call' }),
  appointmentKinds: list({ first: 'First meeting', support: 'Support session' }),
  flagKinds: list({ self_harm: 'Risk of self-harm', contact: 'Unsafe to contact in some ways' }),
  documentKinds: list({ consent: 'Consent form', letter: 'Letter' }),
  endReasons: list({ done: 'Got the help they wanted', lost_touch: 'Lost touch' }),
  declineReasons: list({ not_right: 'Not the right service for them', no_room: 'No room' }),
};

const settings = ok({ lists, updatedAt: null });

const definition = {
  sections: [
    {
      id: 's_1',
      title: 'How things are',
      fields: [
        {
          id: 'f_sleep',
          type: 'long_text',
          label: 'How are you sleeping?',
          required: true,
          classification: 'special_category',
          audiences: 'aggregate_only',
        },
      ],
    },
  ],
};

const summary = (id: string, clientName: string, more: Record<string, unknown> = {}) => ({
  id,
  reference: id === caseId ? 'K7F-2QM' : 'P3D-8WX',
  clientName,
  service: SERVICE,
  state: 'open',
  priority: 'high',
  referredOn: '2026-10-05',
  assigned: ['Ada Lovelace'],
  flag: 'serious',
  lastContactAt: LATER,
  nextAppointmentAt: '2026-12-29T10:00:00.000Z',
  reviewOn: '2027-01-12',
  late: true,
  restricted: true,
  erased: false,
  ...more,
});

const referral = { state: 'referred', assigned: [], flag: null, late: false, lastContactAt: null };

const goal = {
  id: goalId,
  updatedAt: STAMP,
  title: 'Feel safe at home',
  detail: 'New locks, and someone to ring.',
  state: 'active',
  dueOn: '2027-01-31',
  endedOn: null,
  actions: [
    {
      id: uuid(13),
      updatedAt: STAMP,
      title: 'Ring the housing team',
      doneBy: 'staff',
      member: ADA,
      otherName: '',
      dueOn: '2026-12-10',
      doneOn: null,
    },
  ],
};

const appointment = {
  id: uuid(14),
  updatedAt: STAMP,
  kind: 'support',
  startsAt: '2099-01-05T10:00:00.000Z',
  minutes: 60,
  place: 'Harbour library',
  member: ADA,
  note: '',
  state: 'booked',
};

const flag = {
  id: uuid(15),
  updatedAt: STAMP,
  kind: 'self_harm',
  level: 'serious',
  detail: 'Ring the crisis team first if she misses a meeting.',
  reviewOn: '2027-01-05',
  raisedAt: STAMP,
  raisedBy: ADA,
  endedOn: null,
  endedBy: null,
  endNote: '',
  earlier: [],
};

const assessmentRow = {
  id: assessmentId,
  name: 'Wellbeing',
  version: 1,
  doneOn: '2026-11-02',
  finishedAt: null,
  by: ADA,
};

const fullCase = (more: Record<string, unknown> = {}) => ({
  ...summary(caseId, CLIENT),
  client: {
    id: uuid(16),
    givenName: 'Joan',
    familyName: 'Sample',
    knownAs: '',
    pronouns: '',
    bornOn: '1984-03-27',
    email: 'joan@sample.test',
    emailReminders: true,
    phone: '07700 900001',
    address: '1 Harbour Road',
    language: 'English',
    contactAdvice: 'Text only, and never leave a voicemail.',
    emergencyContact: '',
    updatedAt: '2026-10-01T09:00:00.000Z',
    person: null,
    otherCases: [],
  },
  reminderDays: 1,
  reason: 'Joan is planning a move and wants help with it.',
  source: 'council',
  referrer: 'Council housing team',
  referrerContact: 'housing@council.test',
  referrerOrganisation: null,
  fromForm: false,
  openedOn: '2026-10-12',
  closedOn: null,
  endReason: null,
  endSummary: '',
  restrictionReason: 'safeguarding',
  on: [
    { id: uuid(17), kind: 'assigned', member: ADA, team: null, through: [], since: STAMP },
    {
      id: uuid(18),
      kind: 'named',
      member: null,
      team: TEAM,
      through: ['Grace Hopper'],
      since: STAMP,
    },
  ],
  goals: [goal],
  appointments: [
    { ...appointment, reminder: { state: 'sent', startsAt: appointment.startsAt, at: LATER } },
  ],
  flags: [flag],
  documents: [
    {
      id: uuid(19),
      title: 'Signed consent',
      kind: 'consent',
      file: {
        id: uuid(20),
        name: 'consent.pdf',
        type: 'application/pdf',
        bytes: 2048,
        uploadedAt: STAMP,
      },
      addedAt: STAMP,
      addedBy: ADA,
    },
  ],
  assessments: [assessmentRow],
  outcomes: [],
  earlierClosings: [],
  copyRequests: [
    {
      id: uuid(21),
      dueOn: '2027-01-08',
      state: 'waiting',
      exemption: null,
      decidedAt: null,
      decidedBy: null,
    },
  ],
  noteCount: 1,
  emergencyUntil: null,
  updatedAt: '2026-10-01T09:00:00.000Z',
  can: { work: true, allocate: true, restrict: true },
  ...more,
});

const note = (body: string) => ({
  id: uuid(22),
  kind: 'phone',
  happenedAt: LATER,
  minutes: 20,
  body,
  withClient: true,
  namesOthers: false,
  correctsId: null,
  correctedById: null,
  writtenAt: LATER,
  writtenBy: ADA,
});

const service = {
  ...SERVICE,
  description: 'For adults who want help one to one.',
  opensTo: 'people_on_it',
  intakeTeam: TEAM,
  intakeCount: 2,
  waitDays: 28,
  contactDays: 21,
  reviewDays: 90,
  keepMonths: 72,
  reminderDays: 1,
  framework: null,
  form: null,
  formFields: {
    givenName: null,
    familyName: null,
    email: null,
    phone: null,
    reason: null,
    referrer: null,
  },
  inUse: true,
  updatedAt: STAMP,
};

const design = {
  id: formId,
  name: 'Wellbeing',
  purpose: 'At the start, and every three months.',
  inUse: true,
  version: 1,
  publishedAt: STAMP,
  hasDraft: false,
  updatedAt: STAMP,
};

const months = Array.from({ length: 12 }, (_, nth) => ({
  month: `2026-${String(nth + 1).padStart(2, '0')}`,
  referred: nth + 3,
  opened: nth + 1,
  closed: nth,
  declined: nth % 3,
  waiting: 4,
  open: 10 + nth,
  waitDays: nth === 0 ? null : 12,
}));

export interface CasesStub {
  sent: SentRequest[];
  /** The open case as the page now reads it. */
  open: Record<string, unknown>;
}

export const everything = [
  'cases.cases.read',
  'cases.cases.write',
  'cases.cases.allocate',
  'cases.records.restrict',
  'cases.figures.read',
  'cases.settings.manage',
  'platform.break_glass.use',
  'platform.break_glass.review',
  'impact.frameworks.read',
  'impact.results.manage',
];

export async function stubCases(
  page: Page,
  { permissions = everything }: { permissions?: string[] } = {},
): Promise<CasesStub> {
  const stub: CasesStub = { sent: [], open: fullCase() };
  const now = () => ok(stub.open);
  const change =
    (more: Record<string, unknown>): Handler =>
    () => {
      stub.open = { ...stub.open, ...more };
      return now();
    };
  const notes = [note('Rang to say the new locks are in.')];
  const one = `/console/cases/${caseId}`;
  const assessment = () => ({ ...assessmentRow, updatedAt: STAMP, definition, answers: {} });
  const ofCase = { id: caseId, reference: 'K7F-2QM', clientName: CLIENT };
  const grant = {
    id: grantId,
    recordType: 'cases.case',
    recordId: caseId,
    reasonCode: 'risk_to_life',
    grantedAt: STAMP,
    expiresAt: '2026-12-01T10:00:00.000Z',
  };
  const requester = { membershipId: GRACE.id, name: GRACE.name };
  stub.sent = await stubSignedIn(
    page,
    { permissions, modules: ['cases', 'forms', 'impact'] },
    {
      'GET /console/case-overview': ok({
        toDecide: [summary(referralId, REFERRED, referral)],
        toDecideCount: 1,
        waitingCount: 3,
        openCount: 12,
        mineCount: 5,
        lateCount: 1,
        seriousCount: 1,
        formCount: 1,
        copiesWaiting: [{ ...ofCase, dueOn: '2027-01-08' }],
        actions: [
          { id: uuid(13), title: 'Ring the housing team', dueOn: '2026-12-10', case: ofCase },
        ],
        actionCount: 1,
        appointments: [{ ...appointment, case: ofCase }],
        late: [summary(caseId, CLIENT)],
      }),
      'GET /console/cases': ok({
        cases: [summary(caseId, CLIENT), summary(referralId, REFERRED, referral)],
        total: 2,
        nextCursor: null,
      }),
      'POST /console/cases': (body) => {
        const { client } = body as { client: { givenName: string; familyName: string } };
        stub.open = fullCase({
          clientName: `${client.givenName} ${client.familyName}`,
          state: 'referred',
          on: [],
          openedOn: null,
          flags: [],
          copyRequests: [],
        });
        return created(stub.open);
      },
      'GET /console/case-options': ok({
        services: [
          {
            ...SERVICE,
            outcomes: [{ id: outcomeId, name: 'Feels safe' }],
            waitDays: 28,
            contactDays: 21,
            reviewDays: 90,
          },
        ],
        members: [ADA, GRACE],
        teams: [TEAM],
        assessmentForms: [{ id: formId, name: 'Wellbeing' }],
      }),
      'GET /console/case-lists': settings,
      'GET /console/case-figure-lists': settings,
      'GET /console/case-settings': settings,
      'PUT /console/case-settings': (body) => ok({ ...(body as object), updatedAt: LATER }),
      'GET /console/case-referrals': ok({
        responses: [
          {
            id: responseId,
            service: SERVICE,
            submittedAt: LATER,
            boxes: {
              givenName: 'Rosalind',
              familyName: 'Demo',
              email: 'rosalind@demo.test',
              phone: '',
              reason: 'I would like someone to help me with my letters.',
              referrer: '',
            },
          },
        ],
        more: false,
        takesAny: true,
      }),
      'POST /console/case-look-ups': ok({
        cases: [{ id: caseId, reference: 'K7F-2QM', service: 'One-to-one support', state: 'open' }],
      }),
      'GET /console/case-figures': ok({
        services: [SERVICE],
        months,
        caseloads: [
          { id: ADA.id, kind: 'member', name: ADA.name, byMonth: months.map(({ open }) => open) },
          { id: TEAM.id, kind: 'team', name: TEAM.name, byMonth: months.map(() => 3) },
        ],
        sources: [
          { code: 'council', count: 40 },
          { code: 'self', count: 25 },
        ],
        endReasons: [{ code: 'done', count: 30 }],
        outcomes: [
          {
            id: outcomeId,
            name: 'Feels safe',
            results: { reached: 12, partly: 6, not_reached: 3 },
          },
        ],
      }),
      'GET /console/casework-figures': ok({
        service: SERVICE.name,
        framework: { id: uuid(23), name: 'What we want to change' },
        lastMonth: '2026-11',
        indicators: [
          {
            indicatorId: uuid(26),
            name: 'People who feel safe',
            outcome: 'Feels safe',
            unit: 'people',
            unitLabel: '',
            currency: null,
          },
        ],
        counts: [
          { measure: 'referred', outcomeId: null, outcome: null, count: 21 },
          { measure: 'opened', outcomeId: null, outcome: null, count: 18 },
          { measure: 'closed', outcomeId: null, outcome: null, count: 15 },
          { measure: 'reached', outcomeId, outcome: 'Feels safe', count: 12 },
          { measure: 'reached_or_partly', outcomeId, outcome: 'Feels safe', count: 14 },
        ],
        results: [
          {
            id: uuid(27),
            frameworkId: uuid(23),
            indicator: 'People who feel safe',
            unit: 'people',
            unitLabel: '',
            currency: null,
            periodStart: '2026-07-01',
            periodEnd: '2026-09-30',
            value: 31,
          },
        ],
        moreResults: 0,
      }),
      'GET /console/case-services': ok({ services: [service] }),
      [`PUT /console/case-services/${SERVICE.id}`]: (body) =>
        ok({ ...service, reminderDays: (body as typeof service).reminderDays }),
      'GET /console/case-set-up-choices': ok({
        teams: [{ ...TEAM, count: 2 }],
        frameworks: [{ id: uuid(23), name: 'What we want to change' }],
        forms: [],
      }),
      'GET /console/case-assessment-forms': ok({ forms: [design] }),
      [`GET /console/case-assessment-forms/${formId}`]: ok({
        ...design,
        definition,
        definitionUpdatedAt: STAMP,
      }),
      [`GET ${one}`]: now,
      [`PUT ${one}/client`]: (body) => {
        const { email, emailReminders } = body as { email: string; emailReminders: boolean };
        const client = { ...(stub.open['client'] as object), email, emailReminders };
        stub.open = { ...stub.open, client };
        return now();
      },
      [`GET ${one}/notes`]: () => ok({ notes, nextCursor: null }),
      [`POST ${one}/notes`]: (body) => {
        const made = { ...note((body as { body: string }).body), id: uuid(24) };
        notes.unshift(made);
        stub.open = { ...stub.open, noteCount: notes.length };
        return created(made);
      },
      [`GET ${one}/history`]: ok({ events: [], nextCursor: null }),
      [`GET ${one}/copy`]: () =>
        ok({ case: stub.open, notes, assessments: [assessment()], madeAt: LATER }),
      [`GET ${one}/assessments/${assessmentId}`]: () => ok(assessment()),
      [`PUT ${one}/assessments/${assessmentId}`]: (body) => {
        const { answers } = body as { answers: object };
        return ok({ ...assessment(), answers, finishedAt: LATER });
      },
      [`POST ${one}/people`]: change({
        on: [
          { id: uuid(17), kind: 'assigned', member: ADA, team: null, through: [], since: STAMP },
        ],
      }),
      [`POST ${one}/move`]: (body) => {
        const { to, on } = body as { to: string; on: string };
        stub.open = { ...stub.open, state: to, openedOn: to === 'open' ? on : null };
        return now();
      },
      [`POST ${one}/close`]: (body) => {
        const { on, reason, summary: endSummary } = body as Record<string, string>;
        stub.open = { ...stub.open, state: 'closed', closedOn: on, endReason: reason, endSummary };
        return now();
      },
      'GET /console/break-glass': ok({ grants: [] }),
      'POST /console/break-glass': () => {
        stub.open = {
          ...stub.open,
          emergencyUntil: '2099-01-01T10:00:00.000Z',
          can: { work: false, allocate: false, restrict: false },
        };
        return created({ ...grant, expiresAt: '2099-01-01T10:00:00.000Z' });
      },
      'GET /console/break-glass-reviews': ok({ grants: [{ ...grant, requester }] }),
      [`GET /console/break-glass-reviews/${grantId}`]: ok({
        ...grant,
        requester,
        reasonText: 'A neighbour rang, and nobody on the case is answering.',
        reads: [{ auditEventId: uuid(25), action: 'cases.case.viewed', occurredAt: STAMP }],
        review: null,
      }),
      'GET /console/unreached-records': ok({
        records: [{ recordType: 'cases.case', recordId: referralId, reference: 'P3D-8WX' }],
        members: [{ membershipId: ADA.id, name: ADA.name }],
      }),
      [`GET /console/cases/${referralId}`]: problem(404, 'There is no case here.'),
    },
  );
  return stub;
}
