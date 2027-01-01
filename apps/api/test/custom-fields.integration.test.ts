// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's own fields (issue 180) through the whole API against the test
// database, as app_api: the admin defines them, staff fill them in on an
// organisation and a submission, a value must suit its field, a field taken
// away keeps its values for when it comes back, and audit events name the
// column, never a value.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { earlierWordsOf, expectOlderCopyRefused } from './grants-older-copy.ts';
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

    // How many records have each choice, and what a save does once one has gone (#1153).
    const uses = await answer<{ inUse: unknown[] }>(t.send(t.adminA, 'GET', settings));
    expect(uses.inUse).toEqual([
      { field: 'region', option: 'north', records: 1 },
      { field: 'region', option: 'south', records: 1 },
    ]);
    const other = { key: 'west', label: 'West' };
    const gone = { ...region, options: [region.options[1], other] };
    await answer(t.send(t.adminA, 'PUT', settings, { fields: [gone, matched] }));
    await answer(t.send(t.managerA, 'PUT', organisation, { values: { region: null } }));
    await answer(t.send(t.adminA, 'PUT', settings, { fields: [region, matched] }));
    expect((await answer<Values>(t.send(t.managerA, 'GET', organisation))).values).toEqual({
      region: 'north',
    });

    // What each value said before is in the organisation's value history (#1156).
    await answer(t.send(t.managerA, 'PUT', organisation, { values: { region: 'south' } }));
    const history = await answer<{ entries: unknown[] }>(
      t.send(t.managerA, 'GET', organisation.replace(/fields$/, 'history')),
    );
    expect(history.entries).toMatchObject([
      {
        fieldId: 'organisation.custom.region',
        fieldName: 'Region',
        previousValue: 'North',
        newValue: 'South',
      },
      { fieldId: 'organisation.custom.region', previousValue: null, newValue: 'North' },
    ]);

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

    // What a submission's fields said before is kept with its history.
    const kept = await t.rows<{ value: string }>(
      `SELECT value FROM app.earlier_value WHERE entity_id = $1 AND field_id = 'grants.application.custom'`,
      [made.id],
    );
    expect(kept).toEqual([{ value: 'Match funded: Yes' }]);

    // Moving the submission on is no change to its fields; another save of them is.
    await t.rows('UPDATE grants.application SET updated_at = now() WHERE id = $1', [made.id]);
    await expectOlderCopyRefused(t, {
      member: t.managerA,
      url: submission,
      bodies: [{ values: { region: 'north' } }, { values: { region: 'south' } }],
    });

    expect((await t.send(t.managerB, 'GET', submission)).statusCode).toBe(404);
    expect((await t.send(t.managerB, 'GET', organisation)).statusCode).toBe(404);
  });

  it("refuse a programme's values from an older copy, and keep what each said before (ADR 0089)", async () => {
    const onProgrammes = { ...region, key: 'area', label: 'Area', records: ['programme'] };
    await answer(t.send(t.adminA, 'PUT', settings, { fields: [onProgrammes] }));
    const { open } = await t.reviewRound();
    await expectOlderCopyRefused(t, {
      member: t.managerA,
      url: `/console/programmes/${open.programmeId}/fields`,
      bodies: [{ values: { area: 'north' } }, { values: { area: 'south' } }],
    });
    expect(await earlierWordsOf(t, open.programmeId)).toEqual([
      { field_id: 'grants.programme.custom', value: 'Area: Not recorded' },
      { field_id: 'grants.programme.custom', value: 'Area: North' },
    ]);
  });

  it('are not saved on an organisation or a person over what a colleague saved first', async () => {
    const motto = { ...region, key: 'motto', label: 'Motto', type: 'text', options: [] };
    await answer(
      t.send(t.adminA, 'PUT', settings, {
        fields: [
          { ...motto, records: ['organisation'] },
          {
            ...motto,
            key: 'saying',
            label: 'Saying',
            records: ['person'],
            classification: 'personal',
          },
        ],
      }),
    );
    const made = await t.submitted();
    const [ids] = await t.rows<{ organisation: string; person: string }>(
      `SELECT a.organisation_id AS organisation, r.subject_id AS person
         FROM grants.application a
         JOIN party.relationship r ON r.object_id = a.organisation_id
        WHERE a.id = $1`,
      [made.id],
    );
    for (const [url, key] of [
      [`/console/organisations/${ids?.organisation ?? ''}/fields`, 'motto'],
      [`/console/people/${ids?.person ?? ''}/fields`, 'saying'],
    ] as const) {
      type Dated = Values & { updatedAt: string };
      const read = () => answer<Dated>(t.send(t.managerA, 'GET', url));
      const save = (words: string, openedAt: string) =>
        t.send(t.managerA, 'PUT', url, { values: { [key]: words } }, 'console', null, undefined, {
          [openedAtHeader]: openedAt,
        });
      const { updatedAt: opened } = await read();
      const first = await answer<Dated>(save('Onwards', opened));
      expect(first.updatedAt).not.toBe(opened);

      const refused = await save('Upwards', opened);
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toMatchObject({ type: staleProblem.type });
      expect(await read()).toEqual(first);

      expect((await answer<Dated>(save('Upwards', first.updatedAt))).values).toEqual({
        [key]: 'Upwards',
      });
    }
  });
});
