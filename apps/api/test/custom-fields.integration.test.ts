// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's own fields (issue 180) through the whole API against the test
// database, as app_api: the admin defines them, staff fill them in on an
// organisation and a submission, a value must suit its field, a field taken
// away keeps its values for when it comes back, and audit events name the
// column, never a value.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41461');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Values {
  fields: { key: string; type: string }[];
  values: Record<string, unknown>;
}

const region = {
  key: 'region',
  label: 'Region',
  help: '',
  type: 'choice',
  records: ['organisation', 'grant'],
  classification: 'internal',
  options: [
    { key: 'north', label: 'North' },
    { key: 'south', label: 'South' },
  ],
};
const matched = {
  key: 'match_funded',
  label: 'Match funded',
  help: 'Another funder pays part of the cost',
  type: 'yes_no',
  records: ['grant'],
  classification: 'public',
  options: [],
};
const settings = '/console/settings/custom-fields';

describe("a funder's own fields", () => {
  it('are defined by the admin, filled in by staff and audited without values', async () => {
    const empty = await answer<{ fields: unknown[] }>(t.send(t.adminA, 'GET', settings));
    expect(empty.fields).toEqual([]);
    expect((await t.send(t.managerA, 'GET', settings)).statusCode).toBe(403);

    const tenant = await t.send(t.adminA, 'PUT', settings, { fields: [region, matched] });
    expect(tenant.statusCode).toBe(200);
    const twice = await t.send(t.adminA, 'PUT', settings, { fields: [region, region] });
    expect(twice.statusCode).toBe(400);
    const owned = await t.send(t.adminA, 'PUT', settings, {
      fields: [{ ...matched, key: 'tenant_id' }],
    });
    expect(owned.statusCode).toBe(400);

    const made = await t.submitted();
    const [application] = await t.rows<{ organisation_id: string }>(
      'SELECT organisation_id FROM grants.application WHERE id = $1',
      [made.id],
    );
    const organisation = `/console/organisations/${application?.organisation_id ?? ''}/fields`;
    const submission = `/console/submissions/${made.id}/fields`;

    const orgFields = await answer<Values>(t.send(t.managerA, 'GET', organisation));
    expect(orgFields.fields.map(({ key }) => key)).toEqual(['region']);
    expect(orgFields.values).toEqual({});
    const grantFields = await answer<Values>(t.send(t.managerA, 'GET', submission));
    expect(grantFields.fields.map(({ key }) => key)).toEqual(['region', 'match_funded']);

    const wrong = await t.send(t.managerA, 'PUT', organisation, { values: { region: 'east' } });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json<Problem>().detail).toBe('Region must be one of its choices');
    const notHere = await t.send(t.managerA, 'PUT', organisation, {
      values: { match_funded: true },
    });
    expect(notHere.statusCode).toBe(400);

    const saved = await answer<Values>(
      t.send(t.managerA, 'PUT', organisation, { values: { region: 'north' } }),
    );
    expect(saved.values).toEqual({ region: 'north' });
    const grant = await answer<Values>(
      t.send(t.managerA, 'PUT', submission, { values: { region: 'south', match_funded: true } }),
    );
    expect(grant.values).toEqual({ region: 'south', match_funded: true });
    const cleared = await answer<Values>(
      t.send(t.managerA, 'PUT', submission, { values: { match_funded: null } }),
    );
    expect(cleared.values).toEqual({ region: 'south' });

    // Taken away, the values wait; put back, they read again.
    await answer(t.send(t.adminA, 'PUT', settings, { fields: [matched] }));
    expect((await answer<Values>(t.send(t.managerA, 'GET', submission))).values).toEqual({});
    await answer(t.send(t.adminA, 'PUT', settings, { fields: [region, matched] }));
    expect((await answer<Values>(t.send(t.managerA, 'GET', submission))).values).toEqual({
      region: 'south',
    });

    const audits = await t.rows<{ action: string; changes: Record<string, unknown> }>(
      `SELECT action, changes FROM app.audit_event
        WHERE action IN ('grants.application.fields_changed', 'party.organisation.updated',
                         'platform.tenant.updated')
          AND tenant_id = $1 ORDER BY occurred_at, id`,
      [t.tenantA.id],
    );
    expect(audits.map(({ action }) => action)).toEqual(
      expect.arrayContaining([
        'platform.tenant.updated',
        'party.organisation.updated',
        'grants.application.fields_changed',
      ]),
    );
    const text = JSON.stringify(
      audits.filter(({ action }) => action !== 'platform.tenant.updated'),
    );
    expect(text).not.toContain('north');
    expect(text).not.toContain('south');

    expect((await t.send(t.managerB, 'GET', submission)).statusCode).toBe(404);
    expect((await t.send(t.managerB, 'GET', organisation)).statusCode).toBe(404);
  });
});
