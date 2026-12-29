// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a calendar reads from a member's own link (ADR 0093), through the
// whole API against the test database as app_api: each tool's dates for one
// member of staff and one person on the portal, who else's are left out, and
// what stops a link. Making and stopping one is tested with the auth routes
// (../src/auth/calendar.integration.test.ts). Every name is invented.

import { calendarParts, readCalendar } from '@pixel-scientists/domain/calendar';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addVisit, visitRow } from '../../../packages/db/test/assure/fixtures.ts';
import { addCaseParts, childRow } from '../../../packages/db/test/cases/fixtures.ts';
import { addBidParts, bidRow } from '../../../packages/db/test/finder/fixtures.ts';
import {
  accessRow,
  addGovernanceParts,
  meetingRow,
  seatRow,
} from '../../../packages/db/test/governance/fixtures.ts';
import { addMemberParts, rows } from '../../../packages/db/test/membership/fixtures.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import {
  addCandidateParts,
  panelMemberRow,
  slotRow,
  stageRow,
} from '../../../packages/db/test/people/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  createTestUser,
  insertRow,
  type Row,
  type TestTenant,
} from '../../../packages/db/test/tenants.ts';
import {
  addVolunteerParts,
  bookingRow,
  shiftRow,
} from '../../../packages/db/test/volunteers/fixtures.ts';
import { makeCredential } from '../src/modules/connect-secrets.ts';
import { composedFor } from '../src/modules.ts';
import { switchModule } from './modules-on.ts';
import { startProgrammeApi, type ProgrammeApi } from './programme-api.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 90_000 });

const DAY = 86_400_000;
const at = (days: number, minutes = 0) =>
  new Date(Math.floor(Date.now() / DAY) * DAY + days * DAY + (600 + minutes) * 60_000);
const onDay = (days: number) => at(days).toISOString().slice(0, 10);
const stamp = (time: Date) => `${time.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;

interface Owner {
  readonly userId: string;
  readonly membership: string;
  readonly key: string;
}

let t: ProgrammeApi;
let tenant: TestTenant;
let staff: Owner;
let person: Owner;
/** Accounts whose access the auth module says was lost. */
const lost = new Set<string>();

const add = (table: string, row: Row) =>
  asMigratorIn(tenant.id, (client) => insertRow(client, table, row));

async function anOwner(app: 'console' | 'portal', roles: string[]): Promise<Owner> {
  const userId = await createTestUser();
  const membership = await add('app.membership', { tenant_id: tenant.id, user_id: userId, roles });
  const { value, hash } = makeCredential('calendar', tenant.id);
  await add('app.calendar_feed', {
    tenant_id: tenant.id,
    membership_id: membership,
    app,
    token_hash: hash,
  });
  return { userId, membership, key: value };
}

const read = (key: string) =>
  t.api.inject({ method: 'GET', url: `/api${readCalendar.path}?key=${key}` });

/** The calendar's entries, each as its lines with the folds taken out. */
async function entriesOf({ key }: Owner): Promise<Record<string, string>[]> {
  const response = await read(key);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['content-type']).toMatch(/^text\/calendar/);
  expect(response.headers['cache-control']).toBe('no-store');
  return response.body
    .replaceAll('\r\n ', '')
    .split('BEGIN:VEVENT\r\n')
    .slice(1)
    .map((event) =>
      Object.fromEntries(
        event.split('\r\n').flatMap((line) => {
          const mark = line.indexOf(':');
          return mark === -1 ? [] : [[line.slice(0, mark), line.slice(mark + 1)]];
        }),
      ),
    );
}

const titles = async (owner: Owner) => (await entriesOf(owner)).map((entry) => entry['SUMMARY']);

beforeAll(async () => {
  t = await startProgrammeApi('41531', undefined, undefined, (database) => ({
    database,
    mail: { portalOrigin: 'https://apply.example.org' } as never,
    agents: {
      consoleBase: 'https://console.example.org',
      accessLostSince: (userId) => Promise.resolve(lost.has(userId)),
    },
  }));
  tenant = await createTestTenant();
  staff = await anOwner('console', ['case_worker', 'programme_manager', 'bid_manager']);
  person = await anOwner('portal', ['applicant', 'trustee']);
  for (const { module } of calendarParts) await switchModule(tenant, module);

  await asMigratorIn(tenant.id, async (client) => {
    const put = (table: string, row: Row) => insertRow(client, table, row);

    const ofCase = { ...(await addCaseParts(client, tenant)), member: staff.membership };
    const appointment = (change: Row) =>
      put('cases.appointment', childRow.appointment(tenant, ofCase, { minutes: 30, ...change }));
    await appointment({ starts_at: at(2) });
    // Over, called off, and somebody else's.
    await appointment({ starts_at: at(-3) });
    await appointment({ starts_at: at(3), state: 'cancelled' });
    const { member: colleague } = await addCaseParts(client, tenant);
    await appointment({ starts_at: at(4), membership_id: colleague });

    const { organisation, member: visitor } = await addVisit(client, tenant);
    const visit = async (days: number, going: string, change: Row = {}) => {
      const row = { visited_on: onDay(days), planned: true, findings: '', follow_ups: '[]' };
      const id = await put(
        'assure.monitoring_visit',
        visitRow(tenant, organisation, visitor, { ...row, ...change }),
      );
      await client.query(
        'INSERT INTO assure.visit_member (tenant_id, visit_id, membership_id) VALUES ($1, $2, $3)',
        [tenant.id, id, going],
      );
    };
    await visit(5, staff.membership);
    await visit(6, visitor);

    const vacancy = await addCandidateParts(client, tenant);
    const mine = await addPerson(client, tenant, { user_id: person.userId });
    await client.query('UPDATE people.candidate SET person_id = $1 WHERE id = $2', [
      mine,
      vacancy.candidate,
    ]);
    const stage = await put(
      'people.stage',
      stageRow(tenant, vacancy.member, { kind: 'interview', name: 'First interview', position: 1 }),
    );
    await client.query('UPDATE people.candidate SET stage_id = $1 WHERE id = $2', [
      stage,
      vacancy.candidate,
    ]);
    await client.query(
      "UPDATE people.vacancy SET status = 'open', opened_at = now() WHERE id = $1",
      [vacancy.vacancy],
    );
    await put(
      'people.panel_member',
      panelMemberRow(tenant, { ...vacancy, member: staff.membership }, { interviews: true }),
    );
    const slot = (days: number, change: Row = {}) =>
      put(
        'people.slot',
        slotRow(
          tenant,
          { ...vacancy, stage },
          { starts_at: at(days), ends_at: at(days, 45), place: 'Room 2', ...change },
        ),
      );
    await slot(7, { candidate_id: vacancy.candidate, booked_at: at(-1) });
    // Nobody has taken this one, so nobody is going.
    await slot(8);

    const bids = await addBidParts(client, tenant);
    const bid = (title: string, change: Row) =>
      put(
        'finder.bid',
        bidRow(tenant, { ...bids, member: staff.membership }, { title, ...change }),
      );
    await client.query("UPDATE finder.funder SET name = 'The Example Trust' WHERE id = $1", [
      bids.funder,
    ]);
    await bid('Warm rooms', { deadline_on: onDay(9) });
    await bid('Too late', { deadline_on: onDay(-1) });
    await bid('No date', {});
    await bid('Not mine', { deadline_on: onDay(9), owner_id: bids.member });

    const helping = await addVolunteerParts(client, tenant);
    await client.query('UPDATE volunteers.volunteer SET person_id = $1 WHERE id = $2', [
      mine,
      helping.volunteer,
    ]);
    const shift = (days: number, change: Row = {}) =>
      put(
        'volunteers.shift',
        shiftRow(tenant, helping, {
          starts_at: at(days),
          ends_at: at(days, 120),
          place: 'The garden; gate 3',
          ...change,
        }),
      );
    await put('volunteers.booking', bookingRow(tenant, helping, await shift(10)));
    await shift(11);

    const member = await addMemberParts(client, tenant);
    await client.query('UPDATE membership.member SET person_id = $1 WHERE id = $2', [
      mine,
      member.member,
    ]);
    await client.query(
      `UPDATE engage.event SET starts_on = $1 WHERE id =
         (SELECT event_id FROM membership.event WHERE id = $2)`,
      [onDay(12), member.event],
    );
    await put('membership.booking', rows.booking(tenant, { ...member, person: mine }));

    const board = await addGovernanceParts(client, tenant);
    await client.query("UPDATE governance.board SET name = 'Trustees' WHERE id = $1", [
      board.board,
    ]);
    await put('governance.board_member', seatRow(tenant, board, mine));
    const access = await put('governance.trustee_access', accessRow(tenant, board.member, mine));
    await client.query(
      "UPDATE governance.trustee_access SET status = 'active', membership_id = $2 WHERE id = $1",
      [access, person.membership],
    );
    for (let one = 0; one < 25; one += 1) {
      await put(
        'governance.meeting',
        meetingRow(tenant, board, { title: `Meeting ${String(one)}`, held_on: onDay(20 + one) }),
      );
    }
  });
});

afterAll(async () => {
  await t.close();
});

describe('a calendar link', () => {
  it('has a line on the page for each tool that answers it, and no other', () => {
    const sources = composedFor({})
      .calendars.map(({ like }) => `${like.audience} ${like.module} ${like.permission}`)
      // Governance is composed with the platform's own routes.
      .concat('portal governance governance.boards.attend');
    expect(sources.sort()).toEqual(
      calendarParts.map((part) => `${part.app} ${part.module} ${part.permission}`).sort(),
    );
  });

  it("gives a member of staff their own dates still to come, and nobody's name", async () => {
    const entries = await entriesOf(staff);
    expect(entries.map((entry) => entry['SUMMARY'])).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Appointment\\, case [A-Z2-9]{3}-[A-Z2-9]{3}$/),
        expect.stringMatching(/^Monitoring visit: /),
        'First interview: Synthetic project officer',
        'Bid due: Warm rooms\\, The Example Trust',
      ]),
    );
    expect(entries).toHaveLength(4);
    const appointment = entries.find((entry) => entry['SUMMARY']?.startsWith('Appointment'));
    expect(appointment).toMatchObject({ DTSTART: stamp(at(2)), DTEND: stamp(at(2, 30)) });
    expect(appointment?.['UID']).toMatch(/^appointment-[0-9a-f-]+@console\.example\.org$/);
    expect(appointment?.['URL']?.split('/').slice(0, -1).join('/')).toBe(
      `https://console.example.org/${tenant.slug}/cases`,
    );
    expect(appointment).not.toHaveProperty('LOCATION');
  });

  it('gives somebody on the portal theirs, every page of a long list among them', async () => {
    const entries = await entriesOf(person);
    const said = entries.map((entry) => entry['SUMMARY'] ?? '');
    const meetings = said.filter((title) => title.startsWith('Trustees: '));
    // The one the fixture made has been held.
    expect(meetings).toHaveLength(25);
    expect(said.filter((title) => !meetings.includes(title)).sort()).toEqual([
      'Interview: Synthetic project officer',
      'Synthetic workshop',
      'Volunteering: Synthetic garden helper',
    ]);
    const shift = entries.find((entry) => entry['SUMMARY']?.startsWith('Volunteering'));
    expect(shift).toMatchObject({
      DTSTART: stamp(at(10)),
      LOCATION: 'The garden\\; gate 3',
      URL: `https://apply.example.org/${tenant.slug}/volunteering/shifts`,
    });
  });

  it('writes a members’ event with a time as the moment it is in the organisation’s zone', async () => {
    // Next July, when a clock in the United Kingdom is an hour ahead of UTC.
    const year = new Date().getUTCFullYear() + 1;
    await asMigratorIn(tenant.id, async (client) => {
      await client.query(
        `UPDATE engage.event SET starts_on = $2 WHERE tenant_id = $1 AND title = 'Synthetic workshop'`,
        [tenant.id, `${String(year)}-07-14`],
      );
      await client.query(
        `UPDATE membership.event SET starts_time = '10:00', ends_time = '12:30' WHERE tenant_id = $1`,
        [tenant.id],
      );
    });
    const workshop = (await entriesOf(person)).find(
      (entry) => entry['SUMMARY'] === 'Synthetic workshop',
    );
    expect(workshop).toMatchObject({
      DTSTART: `${String(year)}0714T090000Z`,
      DTEND: `${String(year)}0714T113000Z`,
    });
  });

  it('follows a change: a shift that moves, and a tool that is switched off', async () => {
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `UPDATE volunteers.shift SET starts_at = $1, ends_at = $2 WHERE starts_at = $3`,
        [at(13), at(13, 60), at(10)],
      ),
    );
    const moved = (await entriesOf(person)).find((entry) =>
      entry['SUMMARY']?.startsWith('Volunteering'),
    );
    expect(moved).toMatchObject({ DTSTART: stamp(at(13)), DTEND: stamp(at(13, 60)) });
    await switchModule(tenant, 'volunteers', false);
    expect((await titles(person)).some((title) => title?.startsWith('Volunteering'))).toBe(false);
    await switchModule(tenant, 'volunteers');
    expect((await titles(person)).some((title) => title?.startsWith('Volunteering'))).toBe(true);
  });

  it('notes when a calendar read it, once an hour at most', async () => {
    const readAt = () =>
      asMigratorIn(tenant.id, async (client) => {
        const { rows: found } = await client.query<{ last_read_at: Date | null }>(
          'SELECT last_read_at FROM app.calendar_feed WHERE membership_id = $1',
          [staff.membership],
        );
        return found[0]?.last_read_at ?? null;
      });
    await read(staff.key);
    const first = await readAt();
    expect(first).not.toBeNull();
    await read(staff.key);
    expect(await readAt()).toEqual(first);
  });

  it('gives nothing for a key nobody holds, or once the member or their account has gone', async () => {
    const missing = async (key: string) => {
      const response = await read(key);
      expect(response.statusCode).toBe(404);
      expect(response.body).not.toContain('VCALENDAR');
      return response.json<{ detail: string }>().detail;
    };
    const unknown = await missing(makeCredential('calendar', tenant.id).value);
    const elsewhere = await createTestTenant();
    // The right secret under another organisation's id is another credential.
    expect(await missing(makeCredential('calendar', elsewhere.id).value)).toBe(unknown);

    const leaver = await anOwner('console', ['bid_manager']);
    expect((await read(leaver.key)).statusCode).toBe(200);
    lost.add(leaver.userId);
    expect(await missing(leaver.key)).toBe(unknown);
    lost.delete(leaver.userId);
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        "UPDATE app.membership SET status = 'suspended', updated_by = $2 WHERE id = $1",
        [leaver.membership, staff.membership],
      ),
    );
    expect(await missing(leaver.key)).toBe(unknown);
  });

  it('refuses a key that is not one without looking for it', async () => {
    expect((await read('fcd_short')).statusCode).toBe(400);
  });
});
