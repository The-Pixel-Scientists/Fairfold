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
import {
  serviceLinkRow,
  servicePersonRow,
  serviceShareRow,
} from '../../../../packages/db/test/engage/fixtures.ts';
import { addStory } from '../../../../packages/db/test/engage/page-fixtures.ts';
import { addErasureRequest, erase } from '../../../../packages/db/test/erasure/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
} from '../../../../packages/db/test/tenants.ts';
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
    const story = await addStory(client, tenant, id);
    const chosen = { account_name: 'Northfield Trust', audience_name: 'Newsletter' };
    const link = await insertRow(
      client,
      'engage.service_link',
      serviceLinkRow(tenant, id, { ...chosen, audience_id: 'a1b2c3', purpose: 'future_funding' }),
    );
    const share = await insertRow(
      client,
      'engage.service_share',
      serviceShareRow(tenant, link, id),
    );
    await insertRow(
      client,
      'engage.service_person',
      servicePersonRow(tenant, link, story.person, { share_ids: [share] }),
    );
    const another = await addStory(client, tenant, id);
    // What each said before somebody changed it (#1111).
    for (const entityId of [story.story, story.picture, another.story]) {
      const eventId = await insertRow(client, 'app.audit_event', {
        tenant_id: tenant.id,
        request_id: entityId,
        actor_kind: 'system',
        action: 'engage.story.changed',
        entity_type: 'engage.story',
        entity_id: entityId,
        changes: {},
      });
      await insertRow(client, 'app.earlier_value', {
        tenant_id: tenant.id,
        audit_event_id: eventId,
        entity_id: entityId,
        field_id: 'engage.story.body',
        value: 'Synthetic words about a person.',
      });
    }
    return { member: id, mine: story, other: another };
  });

  const data = await inTenant((tx) => engageSubjectData.subjectData(tx, mine.person));
  expect(data['engage.story_consent']).toHaveLength(1);
  expect(data['engage.story_picture_person']).toMatchObject([
    {
      'engage.story_picture_person.picture_id': { value: mine.picture },
      'engage.story_picture.alt_text': { value: 'Two people planting a tree' },
    },
  ]);
  // Whoever asks is told which service, account and audience their address went to.
  expect(data['engage.service_person']).toMatchObject([
    {
      'engage.service_link.service': { value: 'practice' },
      'engage.service_link.account_name': { value: 'Northfield Trust' },
      'engage.service_link.audience_name': { value: 'Newsletter' },
      'engage.service_share.tag': { value: 'Synthetic tag' },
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
  expect(counts).toEqual({
    'engage.story': 1,
    'engage.story_picture': 1,
    'engage.service_person': 1,
  });

  const stories = await asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ id: string; title: string; state: string }>(
      'SELECT id, title, state FROM engage.story',
    );
    return new Map(rows.map((row) => [row.id, row]));
  });
  expect(stories.get(mine.story)).toMatchObject({ title: 'erased', state: 'withdrawn' });
  expect(stories.get(other.story)).toMatchObject({ state: 'published' });
  const kept = await asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ entity_id: string }>(
      'SELECT entity_id FROM app.earlier_value',
    );
    return rows.map(({ entity_id: id }) => id);
  });
  expect(kept).toEqual([other.story]);
});
