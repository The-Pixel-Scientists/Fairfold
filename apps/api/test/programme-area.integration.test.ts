// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a programme funds (ADR 0116), through the whole API against the test
// database, as app_api: it is read, saved, audited, refused where another
// tenant's, and carried in the programme's set-up file.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { answer, startProgrammeApi, type ProgrammeApi, type Problem } from './programme-api.ts';
import { events } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

interface Area {
  words: string;
  postcodes: string[];
  updatedAt: string | null;
}

let t: ProgrammeApi;
beforeAll(async () => {
  t = await startProgrammeApi('41488');
}, 60_000);
afterAll(async () => {
  await t.close();
});

const path = (programmeId: string) => `/console/programmes/${programmeId}/area`;
const NORTH = { words: 'The North East', postcodes: ['NE', 'DH1'] };

describe('where a programme funds', () => {
  it('is nowhere in particular until it is written, then is saved and audited once', async () => {
    const programme = await t.aProgramme();
    expect(await answer<Area>(t.send(t.managerA, 'GET', path(programme.id)))).toEqual({
      words: '',
      postcodes: [],
      updatedAt: null,
    });

    const saved = await answer<Area>(t.send(t.managerA, 'PUT', path(programme.id), NORTH));
    expect(saved).toMatchObject(NORTH);
    // Saving the same again changes nothing and is not audited.
    expect(await answer<Area>(t.send(t.managerA, 'PUT', path(programme.id), NORTH))).toEqual(saved);
    await answer(t.send(t.managerA, 'PUT', path(programme.id), { ...NORTH, postcodes: ['NE'] }));

    const audited = (await events(t.tenantA, 'grants.programme.area_changed')).filter(
      (event) => event.entity_id === programme.id,
    );
    expect(audited.map(({ changes }) => changes)).toEqual([
      {
        'grants.programme_area.words': { before: '', after: 'The North East' },
        'grants.programme_area.postcodes': { before: '', after: 'NE DH1' },
      },
      { 'grants.programme_area.postcodes': { before: 'NE DH1', after: 'NE' } },
    ]);
  });

  it('refuses a whole postcode and looks missing to another tenant', async () => {
    const programme = await t.aProgramme();
    const refused = await t.send(t.managerA, 'PUT', path(programme.id), {
      ...NORTH,
      postcodes: ['NE1 4LP'],
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<Problem>().errors?.[0]?.field).toBe('body.postcodes');
    const nowhere = path(randomUUID());
    expectLooksMissing(
      await t.send(t.managerB, 'GET', path(programme.id)),
      await t.send(t.managerB, 'GET', nowhere),
    );
    expectLooksMissing(
      await t.send(t.managerB, 'PUT', path(programme.id), NORTH),
      await t.send(t.managerB, 'PUT', nowhere, NORTH),
    );
  });

  it('goes with the programme’s set-up file', async () => {
    const programme = await t.aProgramme();
    await answer(t.send(t.managerA, 'PUT', path(programme.id), NORTH));
    const file = await answer<{ area?: unknown }>(
      t.send(t.managerA, 'GET', `/console/programmes/${programme.id}/file`),
    );
    expect(file.area).toEqual(NORTH);
    const imported = await answer<{ id: string }>(
      t.send(t.managerA, 'POST', '/console/programme-files', file),
      201,
    );
    expect(await answer<Area>(t.send(t.managerA, 'GET', path(imported.id)))).toMatchObject(NORTH);
  });
});
