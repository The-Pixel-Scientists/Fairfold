// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for the Field App's specs (ADR 0080): a member with
// one monitoring visit to take out, the phone they set up, and what the
// phone sends. It keeps what the specs change. Answers are plain JSON in the
// shape of the contracts in modules/field/src/contracts.

import type { Page } from '@playwright/test';

import { stubSignedIn } from './auth-api.ts';
import type { Handler, Reply, SentRequest } from './auth-api.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const phoneId = uuid(1);
export const visitId = uuid(2);
export const packetId = uuid(3);
export const sendId = uuid(4);
const MEMBER = { membershipId: uuid(5), name: 'Ada Lovelace' };
const STAMP = '2026-12-01T09:00:00.000Z';
const LATER = '2026-12-01T09:20:00.000Z';

export const PHONE = '/northfield/field/phone';
export const GROUP = 'Harbour Lunch Club';

const ok = (body: unknown): Reply => ({ status: 200, body });
const created = (body: unknown): Reply => ({ status: 201, body });

const rules = { holdDays: 7, lockMinutes: 5, passcodeTries: 8, photos: true };
const visit = {
  kind: 'assure.visit',
  kindLabel: 'Monitoring visit',
  recordId: visitId,
  title: GROUP,
  on: '2026-12-10',
};

const field = (id: string, label: string, kind: string, more: Record<string, unknown> = {}) => ({
  id,
  label,
  help: '',
  kind,
  required: false,
  maxLength: 2000,
  options: [],
  ...more,
});

const findings = field('findings', 'Findings', 'paragraphs', { help: 'What you saw and heard.' });

const packet = () => ({
  ...visit,
  id: packetId,
  detail: 'In person',
  about: [
    { label: 'People to meet', value: 'Grace Hopper' },
    { label: 'Going', value: 'Ada Lovelace' },
  ],
  fields: [
    field('made', 'Has the visit taken place?', 'choice', {
      required: true,
      options: [
        { value: 'yes', label: 'Yes' },
        { value: 'no', label: 'Not yet' },
      ],
    }),
    field('madeOn', 'Day it took place', 'date', {
      help: 'No later than today.',
      askedWhen: { fieldId: 'made', value: 'yes' },
      past: true,
    }),
    field('visitedOn', 'Day it is booked for', 'date', {
      required: true,
      askedWhen: { fieldId: 'made', value: 'no' },
    }),
    field('item.numbers', 'People taking part today', 'line', { help: 'A rough count.' }),
    findings,
    field('actions', 'Follow-up actions to add', 'additions'),
  ],
  answers: {
    made: 'no',
    madeOn: '',
    visitedOn: '2026-12-10',
    'item.numbers': '',
    findings: '',
    actions: [],
  },
  photoRoom: 6,
  takenOutAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
});

const summary = (status: 'applied' | 'waiting' | 'discarded') => ({
  id: sendId,
  kind: visit.kind,
  kindLabel: visit.kindLabel,
  title: GROUP,
  path: `/assure/visits/${visitId}`,
  status,
  sentBy: MEMBER,
  phone: 'Work phone',
  capturedAt: STAMP,
  receivedAt: LATER,
  settledAt: status === 'waiting' ? null : LATER,
  changedCount: 2,
  clashCount: 1,
  photoCount: 1,
});

const submission = (status: 'applied' | 'waiting' | 'discarded', clash = true) => ({
  ...summary(status),
  clashCount: clash ? 1 : 0,
  settledBy: status === 'waiting' ? null : MEMBER,
  changed: [
    { fieldId: 'made', label: 'Has the visit taken place?', outcome: 'applied' },
    {
      fieldId: 'findings',
      label: 'Findings',
      outcome: status === 'waiting' ? 'waiting' : clash ? 'kept_phone' : 'applied',
    },
  ],
  clashes:
    status === 'waiting'
      ? [{ field: findings, record: 'The hall was locked.', phone: 'The hall was open and busy.' }]
      : [],
  waiting: [],
  canSettle: status === 'waiting',
});

const device = (name: string, id: string) => ({
  id,
  name,
  member: MEMBER,
  recordsOut: 1,
  setUpAt: STAMP,
  lastSeenAt: LATER,
  stoppedAt: null,
  stoppedBy: null,
});

const months = Array.from({ length: 12 }, (_, nth) => ({
  month: `2026-${String(nth + 1).padStart(2, '0')}`,
  sent: nth + 2,
  clashed: nth % 4 === 0 ? 1 : 0,
  photos: nth,
}));

export interface FieldStub {
  sent: SentRequest[];
  /** Whether the visit can still be taken out. */
  offered: boolean;
  /** Whether the phone has been stopped, which wipes it when it next checks in. */
  stopped: boolean;
  /** How the one send stands. */
  status: 'applied' | 'waiting' | 'discarded';
}

export const everything = ['field.work.use', 'field.sends.oversee', 'field.settings.manage'];

export async function stubField(
  page: Page,
  { permissions = everything }: { permissions?: string[] } = {},
): Promise<FieldStub> {
  const stub: FieldStub = { sent: [], offered: true, stopped: false, status: 'waiting' };
  let phoneName = 'Work phone';
  const work = () => (stub.offered ? [{ ...visit, detail: 'In person', phones: [] }] : []);
  const phone = () => ({ deviceId: phoneId, name: phoneName, stopped: stub.stopped, rules });
  const settle =
    (status: 'applied' | 'discarded'): Handler =>
    () => {
      stub.status = status;
      return ok(submission(status));
    };
  stub.sent = await stubSignedIn(
    page,
    { permissions, modules: ['field', 'assure'] },
    {
      'GET /console/field-overview': () =>
        ok({
          upcoming: work(),
          upcomingCount: work().length,
          waitingCount: stub.status === 'waiting' ? 1 : 0,
          phoneCount: 1,
          recordsOut: 1,
          whose: 'everyone',
          months,
          middleMinutes: 20,
        }),
      'GET /console/field-work': () => ok({ items: work() }),
      'GET /console/my-phones': ok({ devices: [device('Work phone', phoneId)] }),
      'POST /console/my-phones': (body) => {
        phoneName = (body as { name: string }).name;
        return created(phone());
      },
      [`POST /console/my-phones/${phoneId}/check-in`]: () => ok(phone()),
      [`POST /console/my-phones/${phoneId}/stop`]: ok({ devices: [] }),
      'GET /console/field-phones': ok({
        devices: [device('Work phone', phoneId), device('Tablet', uuid(6))],
        nextCursor: null,
      }),
      'POST /console/field-packets': () => created(packet()),
      [`POST /console/field-packets/${packetId}/remove`]: { status: 204 },
      [`POST /console/field-packets/${packetId}/files`]: created({
        id: uuid(7),
        name: 'photo.jpg',
        type: 'image/jpeg',
        bytes: 2048,
        uploadedAt: STAMP,
      }),
      [`POST /console/field-packets/${packetId}/submission`]: () => {
        stub.offered = false;
        return created(submission('applied', false));
      },
      'GET /console/field-sends': () =>
        ok({
          submissions: [summary(stub.status)],
          kinds: [{ kind: visit.kind, label: visit.kindLabel }],
          nextCursor: null,
        }),
      [`GET /console/field-sends/${sendId}`]: () => ok(submission(stub.status)),
      [`POST /console/field-sends/${sendId}/settle`]: settle('applied'),
      [`POST /console/field-sends/${sendId}/discard`]: settle('discarded'),
      'GET /console/field-settings': ok({
        ...rules,
        kinds: [{ kind: visit.kind, label: 'Monitoring visits', tool: 'Due Diligence', on: true }],
        updatedAt: null,
      }),
    },
  );
  return stub;
}

export const PASSCODE = 'harbour light 7';

/** Sets up the phone and waits for its list of records. */
export async function setUpPhone(page: Page): Promise<void> {
  await page.goto(PHONE);
  await page.getByLabel('Name this phone').fill('Work phone');
  await page.getByLabel('Choose a passcode').fill(PASSCODE);
  await page.getByLabel('Type it again').fill(PASSCODE);
  await page.getByRole('button', { name: 'Set up this phone' }).click();
  await page.getByRole('heading', { level: 1, name: 'Work phone' }).waitFor();
}

export async function unlock(page: Page, passcode = PASSCODE): Promise<void> {
  await page.getByLabel('Passcode for this phone').fill(passcode);
  await page.getByRole('button', { name: 'Unlock' }).click();
}

/** Takes the visit out and opens it. */
export async function openVisit(page: Page): Promise<void> {
  await page.getByRole('button', { name: `Take out ${GROUP}` }).click();
  await page.getByRole('button', { name: `Open ${GROUP}` }).click();
  await page.getByRole('heading', { level: 1, name: GROUP }).waitFor();
}
