// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The link to a mailing service (migration 0565): one open link a tenant,
// which keeps its service, audience and purpose; the key is read by the
// worker alone and is gone once the link has ended; nothing is deleted; a
// person who has been erased is never added, and their id at the service is
// cleared and never set; and the rollback refuses while there is a link.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { addErasureRequest, erase } from '../erasure/fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import {
  addServiceLink,
  insertOutcome,
  serviceLinkRow,
  servicePersonRow,
  serviceShareRow,
} from './fixtures.ts';

const CHECK = '23514';
const TWICE = '23505';
const DENIED = '42501';
const ERASED = '55000';

let tenant: TestTenant;
let member: string;
let link: string;
beforeAll(async () => {
  tenant = await createTestTenant();
  ({ member, link } = await asMigratorIn(tenant.id, (client) => addServiceLink(client, tenant)));
}, 60_000);

const as = (role: 'app_api' | 'app_worker', ...texts: readonly string[]) =>
  asRoleIn(role, tenant.id, async (client) => {
    let last = '';
    for (const text of texts) last = await outcome(client, text);
    return last;
  });

/** What each statement answers in turn, kept until the end and then undone. */
const inTurn = (role: 'app_api' | 'app_worker', texts: readonly string[]) =>
  asRoleIn(role, tenant.id, async (client) => {
    const answers: string[] = [];
    for (const text of texts) {
      await client.query('SAVEPOINT step');
      try {
        await client.query(text);
        answers.push('ok');
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT step');
        answers.push((error as { code?: string }).code ?? 'unknown');
      }
    }
    return answers;
  });

const CHOOSE = `UPDATE engage.service_link
                   SET audience_id = 'first', audience_name = 'First', purpose = 'future_funding'`;

describe('a link to a mailing service', { timeout: 30_000 }, () => {
  it('is the only open one', async () => {
    expect(
      await insertOutcome('app_api', tenant, 'engage.service_link', serviceLinkRow(tenant, member)),
    ).toBe(TWICE);
  });

  it('keeps its service, audience and purpose, and never changes once it has ended', async () => {
    expect(
      await inTurn('app_api', [
        `UPDATE engage.service_link SET audience_id = 'first', audience_name = 'First'`,
        CHOOSE,
        `UPDATE engage.service_link SET purpose = 'newsletter'`,
        `UPDATE engage.service_link SET audience_id = 'second'`,
        `UPDATE engage.service_link SET status = 'ending', ended_at = now(), ended_by = '${member}'`,
        `UPDATE engage.service_link SET status = 'working'`,
        `UPDATE engage.service_link SET status = 'ended'`,
        `UPDATE engage.service_link SET problem = 'key_refused'`,
      ]),
    ).toEqual([CHECK, 'ok', CHECK, CHECK, 'ok', CHECK, 'ok', CHECK]);
  });

  it('has its key read by the worker alone, and cannot end while it has one', async () => {
    expect(await as('app_api', 'SELECT sealed_secret FROM engage.service_link')).toBe(DENIED);
    expect(await as('app_worker', 'SELECT sealed_secret FROM engage.service_link')).toBe('ok');
    expect(
      await inTurn('app_api', [
        `UPDATE engage.service_link
            SET sealed_secret = decode(repeat('ab', 40), 'hex'), key_version = 1`,
        `UPDATE engage.service_link SET status = 'ending', ended_at = now(), ended_by = '${member}'`,
        `UPDATE engage.service_link SET status = 'ended'`,
        `UPDATE engage.service_link SET status = 'ended', sealed_secret = NULL, key_version = NULL`,
      ]),
    ).toEqual(['ok', 'ok', CHECK, 'ok']);
  });

  it('is never deleted, nor is anything under it', async () => {
    for (const role of ['app_api', 'app_worker'] as const) {
      for (const table of ['service_link', 'service_share', 'service_person']) {
        expect(await as(role, `DELETE FROM engage.${table}`), `${role} ${table}`).toBe(DENIED);
      }
    }
  });
});

describe('what is sent', { timeout: 30_000 }, () => {
  it('names a list or a segment by id and everyone by none, each tag and audience once', async () => {
    const share = (change: object) =>
      insertOutcome('app_api', tenant, 'engage.service_share', {
        ...serviceShareRow(tenant, link, member),
        ...change,
      });
    expect(await share({ audience_kind: 'list' })).toBe(CHECK);
    expect(await share({ audience_id: link })).toBe(CHECK);
    expect(await share({ tag: ' Padded' })).toBe(CHECK);
    expect(await share({})).toBe('ok');
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'engage.service_share', serviceShareRow(tenant, link, member)),
    );
    expect(await share({ tag: 'Another' })).toBe(TWICE);
    expect(await share({ tag: 'SYNTHETIC tag', audience_kind: 'list', audience_id: link })).toBe(
      TWICE,
    );
    expect(await share({ tag: 'Another', audience_kind: 'list', audience_id: link })).toBe('ok');
  });
});

describe('somebody who is sent', { timeout: 30_000 }, () => {
  it('is added by the worker alone, once for each address', async () => {
    const person = await asMigratorIn(tenant.id, (client) => addPerson(client, tenant));
    const row = servicePersonRow(tenant, link, person);
    expect(await insertOutcome('app_api', tenant, 'engage.service_person', row)).toBe(DENIED);
    expect(await insertOutcome('app_worker', tenant, 'engage.service_person', row)).toBe('ok');
    await asMigratorIn(tenant.id, (client) => insertRow(client, 'engage.service_person', row));
    expect(await insertOutcome('app_worker', tenant, 'engage.service_person', row)).toBe(TWICE);
    expect(await as('app_api', `UPDATE engage.service_person SET state = 'left'`)).toBe(DENIED);
  });

  it('is asked to be deleted there once erased, and never added again', async () => {
    const [person, waiting] = await asMigratorIn(tenant.id, async (client) => {
      const id = await addPerson(client, tenant);
      const row = servicePersonRow(tenant, link, id, { todo: null });
      return [id, await insertRow(client, 'engage.service_person', row)] as const;
    });
    const request = await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, member, person),
    );
    expect((await erase(tenant, person, request)).code).toBeUndefined();
    const change = (set: string) =>
      as('app_worker', `UPDATE engage.service_person SET ${set} WHERE id = '${waiting}'`);
    expect(await change(`external_id = 'another'`)).toBe(ERASED);
    expect(await change(`external_id = NULL, state = 'erased'`)).toBe('ok');
    expect(
      await insertOutcome(
        'app_worker',
        tenant,
        'engage.service_person',
        servicePersonRow(tenant, link, person),
      ),
    ).toBe(ERASED);
    const found = await asRoleIn('app_worker', tenant.id, async (client) => {
      const { rows: counts } = await client.query<{ done: Record<string, number> }>(
        'SELECT engage.erase_subject($1) AS done',
        [person],
      );
      const { rows } = await client.query('SELECT todo FROM engage.service_person WHERE id = $1', [
        waiting,
      ]);
      return [counts[0]?.done['engage.service_person'], rows];
    });
    expect(found).toEqual([1, [{ todo: 'erase' }]]);
  });
});

describe('migration 0565 down', { timeout: 30_000 }, () => {
  it("refuses while there is a link, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0565_engage_mailing_service', 'down.sql'),
      'utf8',
    );
    const other = await createTestTenant();
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0565 cannot be rolled back while its tables hold rows',
      );
    });
  });
});
