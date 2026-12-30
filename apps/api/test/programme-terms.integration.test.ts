// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's standard agreement terms (#736), through the whole API against
// the test database, as app_api: read, saved, audited by id and never by their
// words, refused from an out-of-date copy, another tenant's look missing, they
// go with the programme's set-up file, and an award offers them until it has
// an agreement of its own.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer } from './programme-api.ts';
import { events } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

interface Terms {
  terms: string;
  updatedAt: string | null;
}
interface Award {
  standardTerms: string;
  agreement: { terms: string } | null;
}

let t: MessagesApi;
beforeAll(async () => {
  t = await startMessagesApi('41498');
}, 60_000);
afterAll(async () => {
  await t.close();
});

const path = (programmeId: string) => `/console/programmes/${programmeId}/terms`;
const TERMS = { terms: 'Spend the grant on what you applied for.\n\nTell us if plans change.' };

describe("a programme's standard terms", () => {
  it('are empty until written, then saved and audited without their words', async () => {
    const { id } = await t.aProgramme();
    expect(await answer<Terms>(t.send(t.managerA, 'GET', path(id)))).toEqual({
      terms: '',
      updatedAt: null,
    });
    const saved = await answer<Terms>(t.send(t.managerA, 'PUT', path(id), TERMS));
    expect(saved).toMatchObject(TERMS);
    // Saving the same again changes nothing and is not audited.
    expect(await answer<Terms>(t.send(t.managerA, 'PUT', path(id), TERMS))).toEqual(saved);
    await answer(t.send(t.managerA, 'PUT', path(id), { terms: '' }));

    const audited = (await events(t.tenantA, 'grants.programme.terms_changed')).filter(
      (event) => event.entity_id === id,
    );
    expect(audited).toHaveLength(2);
    expect(JSON.stringify(audited)).not.toContain('Spend the grant');
  });

  it('are not replaced from an out-of-date copy', async () => {
    const { id } = await t.aProgramme();
    const save = (terms: string, openedAt: string) =>
      t.send(t.managerA, 'PUT', path(id), { terms }, 'console', null, randomUUID(), {
        'opened-at': openedAt,
      });
    const opened = await answer<Terms>(t.send(t.managerA, 'PUT', path(id), TERMS));
    const at = opened.updatedAt ?? '';
    const second = await answer<Terms>(save('A colleague’s words.', at));
    expect((await save('Mine, from before.', at)).statusCode).toBe(409);
    expect(await answer<Terms>(t.send(t.managerA, 'GET', path(id)))).toEqual(second);
  });

  it('look missing to another tenant, and go with the set-up file', async () => {
    const { id } = await t.aProgramme();
    await answer(t.send(t.managerA, 'PUT', path(id), TERMS));
    const nowhere = path(randomUUID());
    expectLooksMissing(
      await t.send(t.managerB, 'GET', path(id)),
      await t.send(t.managerB, 'GET', nowhere),
    );
    expectLooksMissing(
      await t.send(t.managerB, 'PUT', path(id), TERMS),
      await t.send(t.managerB, 'PUT', nowhere, TERMS),
    );

    const file = await answer<{ terms?: string }>(
      t.send(t.managerA, 'GET', `/console/programmes/${id}/file`),
    );
    expect(file.terms).toBe(TERMS.terms);
    const copy = await answer<{ id: string }>(
      t.send(t.managerA, 'POST', '/console/programme-files', file),
      201,
    );
    expect(await answer<Terms>(t.send(t.managerA, 'GET', path(copy.id)))).toMatchObject(TERMS);
  });

  it('are what an agreement starts from, until the award has its own', async () => {
    const { id, round } = await t.submitted();
    await t.recorded(id, accepted(25_000));
    const award = () =>
      answer<Award>(t.send(t.managerA, 'GET', `/console/submissions/${id}/award`));
    expect(await award()).toMatchObject({ standardTerms: '', agreement: null });

    await answer(t.send(t.managerA, 'PUT', path(round.open.round.programmeId), TERMS));
    expect(await award()).toMatchObject({ standardTerms: TERMS.terms, agreement: null });

    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${id}/agreement`, { terms: 'Its own.' }),
    );
    await answer(
      t.send(t.managerA, 'PUT', path(round.open.round.programmeId), { terms: 'Later words.' }),
    );
    expect(await award()).toMatchObject({ standardTerms: '', agreement: { terms: 'Its own.' } });
  });
});
