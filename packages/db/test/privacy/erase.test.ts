// SPDX-License-Identifier: AGPL-3.0-or-later
//
// privacy.erase_subject (migration 0092, ADR 0027): only app_worker runs
// it, only for a party already erased in the transaction's tenant. Erasing
// a person anonymises them in place, so their rights requests survive with
// their kind, dates and clock; the function clears each request's summary
// its tasks' titles, its messages and a lifted hold's details (migrations
// 0425 and 0426), deletes nothing, and after a restore clears the
// restored rows again. Once the person is erased, app_api may clear a
// summary but write no new text or request about them.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { addErasureRequest, callAs, erase } from '../erasure/fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  eventRow,
  HOLD_DETAILS,
  holdRow,
  insertOutcome,
  MESSAGE,
  messageRow,
  requestRow,
  SUMMARY,
  taskRow,
  TITLE,
} from './fixtures.ts';

const ERASE_PRIVACY = 'SELECT privacy.erase_subject($1) AS counts';

let tenant: TestTenant;
let member: string;
let person: string;
let live: string;
let request: string;
let task: string;
let kept: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    member = await addMember(client, tenant);
    person = await addPerson(client, tenant);
    live = await addPerson(client, tenant);
    request = await insertRow(
      client,
      'privacy.rights_request',
      requestRow(tenant, person, member, { kind: 'erasure' }),
    );
    await insertRow(client, 'privacy.request_clock_event', eventRow(tenant, request, member));
    task = await insertRow(client, 'privacy.request_task', taskRow(tenant, request, member));
    kept = await insertRow(client, 'privacy.rights_request', requestRow(tenant, live, member));
    await insertRow(client, 'privacy.request_task', taskRow(tenant, kept, member));
    for (const about of [
      { id: request, party: person },
      { id: kept, party: live },
    ]) {
      await insertRow(client, 'privacy.request_message', messageRow(tenant, about.id, member));
      await insertRow(client, 'privacy.legal_hold', holdRow(tenant, about.party, member));
    }
  });
}, 60_000);

const eraseSubject = (party: string, inTenant: TestTenant | null = tenant) =>
  callAs('app_worker', inTenant ?? undefined, ERASE_PRIVACY, [party]);

const counts = (rows: 0 | 1) => ({
  'privacy.rights_request': rows,
  'privacy.request_task': rows,
  'privacy.request_message': rows,
  'privacy.legal_hold': rows,
});

async function state(): Promise<Row[]> {
  return asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<Row>(
      `SELECT r.id, r.kind, r.subject_person_id, r.received_on, r.summary,
              array_agg(t.title ORDER BY t.title) AS titles,
              (SELECT count(*)::int FROM privacy.request_clock_event e
                WHERE e.tenant_id = r.tenant_id AND e.request_id = r.id) AS events,
              (SELECT array_agg(m.body) FROM privacy.request_message m
                WHERE m.tenant_id = r.tenant_id AND m.request_id = r.id) AS messages,
              (SELECT array_agg(h.details) FROM privacy.legal_hold h
                WHERE h.tenant_id = r.tenant_id AND h.person_id = r.subject_person_id) AS holds
         FROM privacy.rights_request r
         JOIN privacy.request_task t ON t.tenant_id = r.tenant_id AND t.request_id = r.id
        WHERE r.id = ANY ($1)
        GROUP BY r.tenant_id, r.id ORDER BY r.id`,
      [[request, kept]],
    );
    return rows;
  });
}

const cleared = () =>
  [
    {
      id: request,
      kind: 'erasure',
      subject_person_id: person,
      received_on: expect.anything() as unknown,
      summary: null,
      titles: ['erased'],
      events: 1,
      messages: [null],
      holds: [null],
    },
    {
      id: kept,
      kind: 'access',
      subject_person_id: live,
      received_on: expect.anything() as unknown,
      summary: SUMMARY,
      titles: [TITLE],
      events: 0,
      messages: [MESSAGE],
      holds: [HOLD_DETAILS],
    },
  ].sort((a, b) => (a.id < b.id ? -1 : 1));

const CLEARED = ['rights_request', 'request_task', 'legal_hold'] as const;

/** Put the pre-erasure values back, as a restore from backup would, past the guards. */
async function restorePreErasure() {
  await asMigratorIn(tenant.id, async (client: pg.ClientBase) => {
    for (const table of CLEARED) {
      await client.query(`ALTER TABLE privacy.${table} DISABLE TRIGGER refuse_erased_text`);
    }
    await client.query('UPDATE privacy.rights_request SET summary = $1 WHERE id = $2', [
      SUMMARY,
      request,
    ]);
    await client.query('UPDATE privacy.request_task SET title = $1 WHERE id = $2', [TITLE, task]);
    await client.query('UPDATE privacy.legal_hold SET details = $1 WHERE person_id = $2', [
      HOLD_DETAILS,
      person,
    ]);
    await client.query('ALTER TABLE privacy.request_message DISABLE TRIGGER USER');
    await client.query('UPDATE privacy.request_message SET body = $1 WHERE request_id = $2', [
      MESSAGE,
      request,
    ]);
    await client.query('ALTER TABLE privacy.request_message ENABLE TRIGGER USER');
    for (const table of CLEARED) {
      await client.query(`ALTER TABLE privacy.${table} ENABLE TRIGGER refuse_erased_text`);
    }
  });
}

describe('privacy.erase_subject', { timeout: 60_000 }, () => {
  it('runs only for app_worker, only for an erased party of the tenant', async () => {
    expect((await callAs('app_api', tenant, ERASE_PRIVACY, [person])).code).toBe('42501');
    expect((await eraseSubject(person)).code).toBe('55000');
    expect((await eraseSubject(person, null)).code).toBe('55000');
  });

  it("keeps the person's requests through their erasure, and clears only their text", async () => {
    const job = await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, member, person),
    );
    expect((await erase(tenant, person, job)).code).toBeUndefined();
    expect((await eraseSubject(person, await createTestTenant())).code).toBe('55000');

    const { row, code } = await eraseSubject(person);
    expect(code).toBeUndefined();
    expect(row?.['counts']).toEqual(counts(1));
    expect(await state()).toEqual(cleared());
    expect((await eraseSubject(person)).row?.['counts']).toEqual(counts(0));
  });

  it('lets app_api clear a summary, and refuses any new text or request about the person', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const summary = (value: string | null) =>
        outcome(client, 'UPDATE privacy.rights_request SET summary = $1 WHERE id = $2', [
          value,
          request,
        ]);
      expect(await summary(SUMMARY)).toBe('55000');
      expect(await summary(null)).toBe('ok');
      expect(
        await outcome(client, 'UPDATE privacy.request_task SET title = $1 WHERE id = $2', [
          TITLE,
          task,
        ]),
      ).toBe('55000');
    });
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'privacy.rights_request',
        requestRow(tenant, person, member),
      ),
    ).toBe('55000');
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'privacy.request_task',
        taskRow(tenant, request, member),
      ),
    ).toBe('55000');
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'privacy.request_message',
        messageRow(tenant, request, member),
      ),
    ).toBe('55000');
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'privacy.legal_hold',
        holdRow(tenant, person, member, { details: null }),
      ),
    ).toBe('55000');
  });

  it('clears the pre-erasure rows again after a restore', async () => {
    await restorePreErasure();
    expect((await eraseSubject(person)).row?.['counts']).toEqual(counts(1));
    expect(await state()).toEqual(cleared());
  });

  it('leaves a live person alone', async () => {
    expect((await eraseSubject(live)).code).toBe('55000');
  });
});
