// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Applications under way, through the whole API against the test database,
// as app_api: an open round counts what is started, saved lately and sent,
// says nothing of whose they are, and reaches no other funder and no
// applicant.

import { ENOUGH_UNSENT, type ApplicationsUnderWay } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { complete, startApplicationsApi, type ApplicationsApi } from './applications-api.ts';
import { answer } from './programme-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: ApplicationsApi;

beforeAll(async () => {
  t = await startApplicationsApi('41491');
}, 60_000);

afterAll(async () => {
  await t.close();
});

const read = (member = t.managerA) =>
  answer<ApplicationsUnderWay>(t.send(member, 'GET', '/console/applications-under-way'));

describe('applications under way', () => {
  it('counts what is started, worked on and sent in an open round, and names nobody', async () => {
    const { round } = await t.openRound();
    await t.aDraft(t.ann, round.id);
    const old = await t.aDraft(t.ben, round.id);
    await answer(t.save(t.ben, old, { f_title: 'Synthetic unsent answer' }));
    // Started a month ago, and still being worked on.
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        "UPDATE grants.application SET created_at = now() - interval '30 days' WHERE id = $1",
        [old.id],
      ),
    );
    const done = await t.saved(t.ann, await t.aDraft(t.ann, round.id), complete);
    await answer(t.submit(t.ann, done));

    const counts = await read();
    expect(counts.rounds.find(({ id }) => id === round.id)).toMatchObject({
      unsent: 2,
      // Too few being written to say which of them has gone quiet.
      startedLately: null,
      changedLately: null,
      sent: 1,
      sentLately: 1,
    });
    expect(JSON.stringify(counts)).not.toMatch(/Synthetic|Allotment|answers/);

    for (let more = 2; more < ENOUGH_UNSENT; more += 1) await t.aDraft(t.ann, round.id);
    expect((await read()).rounds.find(({ id }) => id === round.id)).toMatchObject({
      unsent: 5,
      // A word, so that five of five never says that nobody has stalled, nor none that all have.
      startedLately: 'most',
      changedLately: 'most',
    });

    const other = await read(t.managerB);
    expect(other.rounds.map(({ id }) => id)).not.toContain(round.id);
    const applicant = await t.send(t.ann, 'GET', '/console/applications-under-way');
    expect(applicant.statusCode).toBeGreaterThanOrEqual(401);

    await t.changeRound(round.id, "closes_at = now() - interval '1 hour'");
    expect((await read()).rounds.map(({ id }) => id)).not.toContain(round.id);
  });

  it('shows an open round that nobody has started on', async () => {
    const { round } = await t.openRound();
    expect((await read()).rounds.find(({ id }) => id === round.id)).toMatchObject({
      unsent: 0,
      sent: 0,
    });
  });
});
