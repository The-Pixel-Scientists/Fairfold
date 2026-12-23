// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Engage's contributions to subject access and erasure for the stories a
// person is in, against the test database as app_worker in a tenant's
// transaction (ADR 0027, ADR 0071). Neither depends on the tenant having
// engage switched on (this one has no switch row).

import { afterAll, beforeAll, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addStory } from '../../../../packages/db/test/engage/page-fixtures.ts';
import { addErasureRequest, erase } from '../../../../packages/db/test/erasure/fixtures.ts';
import { addMember, asMigratorIn, createTestTenant } from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import { engageErasure } from './erasure.ts';
import { engageSubjectData } from './subject-data.ts';

let worker: ReturnType<typeof createDatabase<unknown>>;

beforeAll(() => {
  const { host, port, database, password } = databaseSettings('app_worker', 2);
  worker = createDatabase<unknown>({
    host,
    port,
    database,
    password,
    role: 'app_worker',
    maxConnections: 2,
    applicationName: 'tps-db-tests',
  });
});

afterAll(() => worker.destroy());

it('gives a person the pictures they are in, then clears the stories once they are erased', async () => {
  const tenant = await createTestTenant();
  const inTenant = <T>(work: (tx: Tx) => Promise<T>) =>
    withTenant(worker, trustedTenantId(tenant.id), work);
  const { member, mine, other } = await asMigratorIn(tenant.id, async (client) => {
    const id = await addMember(client, tenant, ['programme_manager']);
    return {
      member: id,
      mine: await addStory(client, tenant, id),
      other: await addStory(client, tenant, id),
    };
  });

  const data = await inTenant((tx) => engageSubjectData.subjectData(tx, mine.person));
  expect(data['engage.story_consent']).toHaveLength(1);
  expect(data['engage.story_picture_person']).toMatchObject([
    {
      'engage.story_picture_person.picture_id': { value: mine.picture },
      'engage.story_picture.alt_text': { value: 'Two people planting a tree' },
    },
  ]);

  const request = await asMigratorIn(tenant.id, (client) =>
    addErasureRequest(client, tenant, member, mine.person),
  );
  expect((await erase(tenant, mine.person, request)).code).toBeUndefined();
  const counts = await inTenant((tx) =>
    engageErasure.erase(tx, [
      { partyId: mine.person, givenName: null, familyName: null, email: null, accountId: null },
    ]),
  );
  expect(counts).toEqual({ 'engage.story': 1, 'engage.story_picture': 1 });

  const stories = await asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ id: string; title: string; state: string }>(
      'SELECT id, title, state FROM engage.story',
    );
    return new Map(rows.map((row) => [row.id, row]));
  });
  expect(stories.get(mine.story)).toMatchObject({ title: 'erased', state: 'withdrawn' });
  expect(stories.get(other.story)).toMatchObject({ state: 'published' });
});
