// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's own consent purposes (migration 0362) through the whole API
// against the test database, as app_api: the admin adds and archives them,
// a saved key cannot be taken away, and each change writes a configuration
// version and an audit event that name the purposes, never a person.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, rowsOf, type Problem } from './programme-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41462');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Purposes {
  purposes: { key: string; label: string; description: string; archived: boolean }[];
}

const settings = '/console/settings/consent-purposes';
const funding = {
  key: 'future_funding',
  label: 'Future funding opportunities',
  description: 'News about future funding rounds',
  archived: false,
};
const events = {
  key: 'events',
  label: 'Events',
  description: 'Invitations to our events',
  archived: false,
};

describe("a funder's consent purposes", () => {
  it('start as the default, and are changed by the admin alone', async () => {
    expect(await answer<Purposes>(t.send(t.adminA, 'GET', settings))).toMatchObject({
      purposes: [funding],
    });
    expect((await t.send(t.managerA, 'GET', settings)).statusCode).toBe(403);
    expect((await t.send(t.managerA, 'PUT', settings, { purposes: [funding] })).statusCode).toBe(
      403,
    );
  });

  it('are added and archived with a version and an audit event, and keep every saved key', async () => {
    const saved = await answer<Purposes>(
      t.send(t.adminA, 'PUT', settings, { purposes: [{ ...funding, archived: true }, events] }),
    );
    expect(saved.purposes.map(({ key, archived }) => [key, archived])).toEqual([
      ['future_funding', true],
      ['events', false],
    ]);
    expect(await answer<Purposes>(t.send(t.adminA, 'GET', settings))).toEqual(saved);

    const removed = await t.send(t.adminA, 'PUT', settings, { purposes: [events] });
    expect(removed.statusCode).toBe(400);
    expect(removed.json<Problem>().errors?.[0]?.message).toBe(
      'Archive Future funding opportunities rather than removing it: what people chose for it stays on record',
    );
    const allArchived = await t.send(t.adminA, 'PUT', settings, {
      purposes: [funding, events].map((purpose) => ({ ...purpose, archived: true })),
    });
    expect(allArchived.statusCode).toBe(400);
    const twice = await t.send(t.adminA, 'PUT', settings, { purposes: [funding, funding] });
    expect(twice.statusCode).toBe(400);
    const notAKey = await t.send(t.adminA, 'PUT', settings, {
      purposes: [funding, { ...events, key: 'Events!' }],
    });
    expect(notAKey.statusCode).toBe(400);

    const audits = await t.rows<{ changes: Record<string, unknown> }>(
      `SELECT changes FROM app.audit_event
        WHERE action = 'platform.tenant.updated' AND tenant_id = $1 ORDER BY occurred_at, id`,
      [t.tenantA.id],
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.changes).toEqual({
      'app.tenant.consent_purposes': {
        before: ['purpose future_funding: Future funding opportunities'],
        after: [
          'purpose future_funding: Future funding opportunities (archived)',
          'purpose events: Events',
        ],
      },
    });
    const versions = await t.rows<{ entity_type: string }>(
      `SELECT entity_type FROM app.config_version WHERE tenant_id = $1 AND entity_id = $1`,
      [t.tenantA.id],
    );
    expect(versions.map(({ entity_type }) => entity_type)).toContain('platform.tenant');

    // Another funder keeps its own.
    expect(
      await rowsOf(t.tenantB, 'SELECT consent_purposes FROM app.tenant WHERE id = $1', [
        t.tenantB.id,
      ]),
    ).toEqual([{ consent_purposes: {} }]);
  });
});
