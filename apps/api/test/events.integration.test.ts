// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Events and who came to them (#211), through the whole API against the test
// database, as app_api: who may read and write, an event's links to a
// programme and a registration form, recording each person once, taking in
// sign-ups from the form, cancelling, one person's and one organisation's
// events, the figures, a merge, and another funder seeing none of it. Every
// name is invented.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { engageRefusals } from '@pixel-scientists/engage/contracts';
import { engageRepoint } from '@pixel-scientists/engage/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import {
  addFormsParts,
  anonymousRow,
  responseRow,
} from '../../../packages/db/test/forms/fixtures.ts';
import { addOrganisation, addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { switchModule } from './modules-on.ts';
import { expectOlderCopyRefused, sending } from './older-copy.ts';
import {
  answer,
  programmeBody,
  startProgrammeApi,
  type Method,
  type Problem,
  type Programme,
  type ProgrammeApi,
} from './programme-api.ts';
import { addMember, events, type Member } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

interface Counts {
  invited: number;
  registered: number;
  attended: number;
  spoke: number;
  didNotAttend: number;
  total: number;
}

interface Event {
  id: string;
  title: string;
  kind: string;
  startsOn: string;
  endsOn: string | null;
  programme: { id: string; title: string } | null;
  registrationForm: { id: string; title: string } | null;
  cancelledAt: string | null;
  counts: Counts;
  attendees: {
    id: string;
    personId: string;
    personName: string | null;
    organisationId: string | null;
    organisationName: string | null;
    status: string;
    source: string;
    updatedAt: string;
  }[];
}

interface EventList {
  figures: {
    upcoming: number;
    heldLastYear: number;
    attendedLastYear: number;
    peopleLastYear: number;
    turnoutPercent: number | null;
  };
  events: { id: string; counts: Counts }[];
}

interface Attendance {
  events: number;
  came: number;
  spoke: number;
  entries: { eventId: string; status: string; organisationName: string | null }[];
}

const EVENTS = '/console/events';

// The API's own role, for the merge's re-point, which no route of engage's runs.
const apiSettings = databaseSettings('app_api', 2);
const asApi = createDatabase<unknown>({
  host: apiSettings.host,
  port: apiSettings.port,
  database: apiSettings.database,
  password: apiSettings.password,
  role: 'app_api',
  maxConnections: 2,
  applicationName: 'tps-api-tests',
});

let t: ProgrammeApi;
let analyst: Member;

beforeAll(async () => {
  t = await startProgrammeApi('41484');
  await Promise.all([t.tenantA, t.tenantB].map((tenant) => switchModule(tenant, 'engage')));
  analyst = await addMember(t.tenantA, 'console', 'analyst');
}, 60_000);

afterAll(async () => {
  await asApi.destroy();
  await t.close();
});

const send = (method: Method, url: string, body?: unknown, member: Member = t.managerA) =>
  t.send(member, method, url, body);

const day = (offset: number): string => {
  const now = new Date();
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  return `${String(at.getFullYear())}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
};

const eventBody = (change: object = {}) => ({
  title: `Synthetic convening ${randomUUID().slice(0, 8)}`,
  kind: 'convening',
  startsOn: day(14),
  endsOn: null,
  place: 'Synthetic Hall',
  description: '',
  capacity: 40,
  programmeId: null,
  registrationFormId: null,
  ...change,
});

const anEvent = (change: object = {}) =>
  answer<Event>(send('POST', EVENTS, eventBody(change)), 201);

const aPerson = () =>
  asMigratorIn(t.tenantA.id, (client) => addPerson(client, t.tenantA, { given_name: 'Synthetic' }));

const anOrganisation = () =>
  asMigratorIn(t.tenantA.id, (client) => addOrganisation(client, t.tenantA));

const record = (
  eventId: string,
  personId: string,
  status = 'registered',
  organisationId = null as string | null,
) => send('POST', `${EVENTS}/${eventId}/attendees`, { personId, organisationId, status });

describe('events', () => {
  it('lets a programme manager write, an analyst only read, and no one else in', async () => {
    const { id } = await anEvent();
    const routes: [Method, string, unknown, 'read' | 'write'][] = [
      ['GET', EVENTS, undefined, 'read'],
      ['GET', '/console/event-choices', undefined, 'read'],
      ['GET', `${EVENTS}/${id}`, undefined, 'read'],
      ['POST', EVENTS, eventBody(), 'write'],
      ['PUT', `${EVENTS}/${id}`, eventBody(), 'write'],
    ];
    for (const [method, url, body, needs] of routes) {
      expect((await send(method, url, body, t.reviewerA)).statusCode, url).toBe(403);
      const reader = await send(method, url, body, analyst);
      expect(reader.statusCode, `${method} ${url}`).toBe(needs === 'write' ? 403 : 200);
    }
  });

  it('links to a programme and a registration form of the funder’s own, and refuses others', async () => {
    const programme = await answer<Programme>(
      send('POST', '/console/programmes', programmeBody()),
      201,
    );
    const form = await asMigratorIn(t.tenantA.id, (client) =>
      addFormsParts(client, t.tenantA, { kind: 'registration', title: 'Synthetic sign-up' }),
    );
    const choices = await answer<{
      programmes: { id: string }[];
      registrationForms: { id: string }[];
    }>(send('GET', '/console/event-choices'));
    expect(choices.programmes.map(({ id }) => id)).toContain(programme.id);
    expect(choices.registrationForms.map(({ id }) => id)).toContain(form.form);

    const linked = await anEvent({ programmeId: programme.id, registrationFormId: form.form });
    expect(linked.programme).toEqual({ id: programme.id, title: programme.title });
    expect(linked.registrationForm).toEqual({ id: form.form, title: 'Synthetic sign-up' });

    const stranger = await answer<Problem>(
      send('POST', EVENTS, eventBody({ programmeId: randomUUID() })),
      400,
    );
    expect(stranger.detail).toBe(engageRefusals.noProgramme);
    const feedback = await asMigratorIn(t.tenantA.id, (client) =>
      addFormsParts(client, t.tenantA, { kind: 'feedback' }),
    );
    const notSignUp = await answer<Problem>(
      send('POST', EVENTS, eventBody({ registrationFormId: feedback.form })),
      400,
    );
    expect(notSignUp.detail).toBe(engageRefusals.notRegistrationForm);
  });

  it('records each person once, changes their part, and counts them', async () => {
    const event = await anEvent();
    const [one, two] = [await aPerson(), await aPerson()];
    const organisation = await anOrganisation();
    await answer<Event>(record(event.id, one, 'registered', organisation));
    const twice = await answer<Problem>(record(event.id, one), 400);
    expect(twice.detail).toBe(engageRefusals.alreadyAtEvent);
    const unknown = await answer<Problem>(record(event.id, randomUUID()), 400);
    expect(unknown.detail).toBe(engageRefusals.noPerson);

    const both = await answer<Event>(record(event.id, two, 'invited'));
    expect(both.counts).toMatchObject({ invited: 1, registered: 1, total: 2 });
    const first = both.attendees.find(({ personId }) => personId === one);
    expect(first).toMatchObject({
      personName: 'Synthetic',
      organisationId: organisation,
      source: 'staff',
    });

    const came = await answer<Event>(
      send('PUT', `${EVENTS}/${event.id}/attendees/${first?.id ?? ''}`, {
        organisationId: organisation,
        status: 'spoke',
      }),
    );
    expect(came.counts).toMatchObject({ invited: 1, spoke: 1, registered: 0, total: 2 });
    expect(JSON.stringify(await events(t.tenantA, 'engage.event_attendee.changed'))).toContain(
      first?.id,
    );

    const removable = await answer<Problem>(send('DELETE', `${EVENTS}/${event.id}`), 409);
    expect(removable.detail).toBe(engageRefusals.eventHasPeople);
    const second = came.attendees.find(({ personId }) => personId === two);
    const fewer = await answer<Event>(
      send('DELETE', `${EVENTS}/${event.id}/attendees/${second?.id ?? ''}`),
    );
    expect(fewer.counts.total).toBe(1);

    const theirs = await answer<Attendance>(
      send('GET', `/console/event-attendance?organisation=${organisation}`),
    );
    expect(theirs).toMatchObject({ events: 1, came: 1, spoke: 1 });
    const mine = await answer<Attendance>(send('GET', `/console/event-attendance?person=${one}`));
    expect(mine.entries).toEqual([
      expect.objectContaining({ eventId: event.id, status: 'spoke' }) as unknown,
    ]);
    await answer<Problem>(send('GET', '/console/event-attendance'), 400);
  });

  it('changes nobody’s part from a copy somebody has changed since, and keeps who they came for (ADR 0089)', async () => {
    const event = await anEvent();
    const organisation = await anOrganisation();
    const { attendees } = await answer<Event>(
      record(event.id, await aPerson(), 'registered', organisation),
    );
    const id = attendees[0]?.id ?? '';
    await expectOlderCopyRefused<Event>(sending(t, t.managerA), {
      url: `${EVENTS}/${event.id}/attendees/${id}`,
      read: `${EVENTS}/${event.id}`,
      bodies: [
        { organisationId: null, status: 'registered' },
        { organisationId: organisation, status: 'spoke' },
      ],
      timeOf: (read) => read.attendees[0]?.updatedAt,
    });
    const recorded = await events(t.tenantA, 'engage.event_attendee.changed');
    expect(
      recorded
        .filter((row) => row.entity_id === id)
        .map(({ changes }) => changes['engage.event_attendee.organisation_id']),
    ).toEqual([
      { before: organisation, after: null },
      { before: null, after: organisation },
    ]);
  });

  it('takes in everyone who signed in and sent the registration form, once', async () => {
    const form = await asMigratorIn(t.tenantA.id, async (client) => {
      const parts = await addFormsParts(client, t.tenantA, { kind: 'registration' });
      await insertRow(client, 'forms.response', responseRow(t.tenantA, parts));
      await insertRow(client, 'forms.response', anonymousRow(t.tenantA, parts));
      return parts;
    });
    const plain = await anEvent();
    const none = await answer<Problem>(send('POST', `${EVENTS}/${plain.id}/registrations`), 409);
    expect(none.detail).toBe(engageRefusals.noRegistrationForm);

    const event = await anEvent({ registrationFormId: form.form });
    const taken = await answer<{ added: number; already: number; anonymous: number; event: Event }>(
      send('POST', `${EVENTS}/${event.id}/registrations`),
    );
    expect(taken).toMatchObject({ added: 1, already: 0, anonymous: 1 });
    expect(taken.event.attendees).toEqual([
      expect.objectContaining({
        personId: form.person,
        status: 'registered',
        source: 'registration_form',
      }) as unknown,
    ]);
    const again = await answer<{ added: number; already: number }>(
      send('POST', `${EVENTS}/${event.id}/registrations`),
    );
    expect(again).toMatchObject({ added: 0, already: 1 });
  });

  it('is cancelled, keeping who registered, and then changes no more', async () => {
    const event = await anEvent();
    await answer<Event>(record(event.id, await aPerson()));
    const cancelled = await answer<Event>(send('POST', `${EVENTS}/${event.id}/cancel`));
    expect(cancelled.cancelledAt).not.toBeNull();
    expect(cancelled.counts.total).toBe(1);
    const late = await answer<Problem>(record(event.id, await aPerson()), 409);
    expect(late.detail).toBe(engageRefusals.eventCancelled);
    const change = await answer<Problem>(send('PUT', `${EVENTS}/${event.id}`, eventBody()), 409);
    expect(change.detail).toBe(engageRefusals.eventCancelled);
  });

  it('keeps in its history somebody who was taken off it (#1211)', async () => {
    const event = await anEvent();
    const { attendees } = await answer<Event>(record(event.id, await aPerson()));
    const place = attendees[0]?.id ?? '';
    await answer<Event>(send('DELETE', `${EVENTS}/${event.id}/attendees/${place}`));
    const { events } = await answer<{ events: { action: string; changes: object }[] }>(
      send('GET', `${EVENTS}/${event.id}/history`),
    );
    // The event's own id is left out: this is its page.
    expect(events.slice(0, 2)).toMatchObject([
      {
        action: 'engage.event_attendee.removed',
        changes: { 'engage.event_attendee.status': { before: 'registered' } },
      },
      { action: 'engage.event_attendee.added' },
    ]);
    expect(Object.keys(events[0]?.changes ?? {})).toEqual(['engage.event_attendee.status']);
  });

  it('keeps in its history what each part was, and drops the words with it (#1111)', async () => {
    const event = await anEvent({ description: 'Meet the partners.' });
    await answer<Event>(
      send(
        'PUT',
        `${EVENTS}/${event.id}`,
        eventBody({ title: 'Moved', startsOn: day(21), place: 'Town hall', capacity: 60 }),
      ),
    );
    const { events } = await answer<{ events: { changes: object }[] }>(
      send('GET', `${EVENTS}/${event.id}/history`),
    );
    expect(events[0]?.changes).toEqual({
      'engage.event.title': { before: event.title, after: 'Moved' },
      'engage.event.starts_on': { before: day(14), after: day(21) },
      'engage.event.place': { before: 'Synthetic Hall', after: 'Town hall' },
      'engage.event.capacity': { before: 40, after: 60 },
      'engage.event.description': { before: 'Meet the partners.' },
    });
    const kept = () =>
      asMigratorIn(t.tenantA.id, async (client) => {
        const { rowCount } = await client.query(
          'SELECT 1 FROM app.earlier_value WHERE entity_id = $1',
          [event.id],
        );
        return rowCount;
      });
    expect(await kept()).toBe(1);
    expect((await send('DELETE', `${EVENTS}/${event.id}`)).statusCode).toBe(204);
    expect(await kept()).toBe(0);
  });

  it('sums up the last twelve months and what is coming', async () => {
    const before = (await answer<EventList>(send('GET', EVENTS))).figures;
    const past = await anEvent({ startsOn: day(-30), capacity: null });
    await answer<Event>(record(past.id, await aPerson(), 'attended'));
    await answer<Event>(record(past.id, await aPerson(), 'did_not_attend'));
    await anEvent({ startsOn: day(7) });
    const after = await answer<EventList>(send('GET', EVENTS));
    expect(after.figures.heldLastYear - before.heldLastYear).toBe(1);
    expect(after.figures.attendedLastYear - before.attendedLastYear).toBe(1);
    expect(after.figures.peopleLastYear - before.peopleLastYear).toBe(1);
    expect(after.figures.upcoming - before.upcoming).toBe(1);
    expect(after.figures.turnoutPercent).not.toBeNull();
    expect(after.events.find(({ id }) => id === past.id)?.counts).toMatchObject({
      attended: 1,
      didNotAttend: 1,
    });
  });

  it('removes an event no one is recorded against, and is out of reach of another funder', async () => {
    const event = await anEvent();
    const nowhere = randomUUID();
    expectLooksMissing(
      await send('GET', `${EVENTS}/${event.id}`, undefined, t.managerB),
      await send('GET', `${EVENTS}/${nowhere}`, undefined, t.managerB),
    );
    expectLooksMissing(
      await send('POST', `${EVENTS}/${event.id}/cancel`, undefined, t.managerB),
      await send('POST', `${EVENTS}/${nowhere}/cancel`, undefined, t.managerB),
    );
    const theirs = await answer<EventList>(send('GET', EVENTS, undefined, t.managerB));
    expect(theirs.events.map(({ id }) => id)).not.toContain(event.id);
    expect((await send('DELETE', `${EVENTS}/${event.id}`)).statusCode).toBe(204);
    expectLooksMissing(
      await send('GET', `${EVENTS}/${event.id}`),
      await send('GET', `${EVENTS}/${nowhere}`),
    );
  });

  it('moves a merged person’s attendance to the survivor', async () => {
    const [loser, survivor] = [await aPerson(), await aPerson()];
    const event = await anEvent();
    await answer<Event>(record(event.id, loser, 'attended'));
    const result = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      engageRepoint.repoint(tx, { loserId: loser, survivorId: survivor, kind: 'person' }),
    );
    expect(result).toMatchObject({ ok: true, rows: [{ table: 'engage.event_attendee' }] });
    const after = await answer<Event>(send('GET', `${EVENTS}/${event.id}`));
    expect(after.attendees.map(({ personId }) => personId)).toEqual([survivor]);
  });
});
