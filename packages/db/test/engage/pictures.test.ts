// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Pictures in stories (migration 0436, ADR 0071): each says what it shows,
// they change only while the story is a draft, a story is published only
// while everyone recognisable agreed to their picture, and a story that
// comes down lets go of its files. engage.erase_subject() clears the
// stories a person is in once party has erased them.

import { beforeAll, describe, expect, it } from 'vitest';

import { addErasureRequest, callAs, erase } from '../erasure/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import { addStory, publishStory, type TestStory } from './page-fixtures.ts';

const STAYS = '55000';
const CHECK = '23514';
const DENIED = '42501';
const NAMED = '23503';

let tenant: TestTenant;
let member: string;
let draft: TestStory;
let live: TestStory;

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    member = await addMember(client, tenant);
    draft = await addStory(client, tenant, member, { publish: false });
    live = await addStory(client, tenant, member);
  });
}, 60_000);

const as = (role: 'app_api' | 'app_worker', text: string, values: readonly unknown[] = []) =>
  asRoleIn(role, tenant.id, (client) => outcome(client, text, values));

const rowOf = (table: string, id: string) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT * FROM ${table} WHERE id = $1`,
      [id],
    );
    return rows[0];
  });

describe('a picture', { timeout: 60_000 }, () => {
  it('says what it shows, and is changed only while its story is a draft', async () => {
    const words = 'UPDATE engage.story_picture SET alt_text = $2 WHERE id = $1';
    expect(await as('app_api', words, [draft.picture, 'A tree in a pot'])).toBe('ok');
    expect(await as('app_api', words, [draft.picture, ''])).toBe(CHECK);
    expect(await as('app_api', words, [live.picture, 'A tree in a pot'])).toBe(STAYS);
    expect(await as('app_worker', words, [draft.picture, 'A tree in a pot'])).toBe(DENIED);
  });

  it('can be taken away at any time, and only a draft forgets it', async () => {
    const away = 'UPDATE engage.story_picture SET file_id = NULL WHERE id = $1';
    const remove = 'DELETE FROM engage.story_picture WHERE id = $1';
    expect(await as('app_api', away, [live.picture])).toBe('ok');
    expect(await as('app_api', remove, [live.picture])).toBe(STAYS);
    expect(await as('app_api', remove, [draft.picture])).toBe('ok');
    expect(await as('app_api', 'DELETE FROM engage.story WHERE id = $1', [draft.story])).toBe('ok');
  });
});

describe('a consent', { timeout: 60_000 }, () => {
  const REMOVE = 'DELETE FROM engage.story_consent WHERE id = $1';

  it('stays while a picture names it, and can go once none does', async () => {
    const { consent, picture } = await asMigratorIn(tenant.id, (client) =>
      addStory(client, tenant, member, { publish: false }),
    );
    expect(await as('app_api', REMOVE, [consent])).toBe(NAMED);
    const after = await asRoleIn('app_api', tenant.id, async (client) => {
      await client.query('DELETE FROM engage.story_picture WHERE id = $1', [picture]);
      return outcome(client, REMOVE, [consent]);
    });
    expect(after).toBe('ok');
  });

  it('goes with its draft, and so does the picture that names it', async () => {
    const { story } = await asMigratorIn(tenant.id, (client) =>
      addStory(client, tenant, member, { publish: false }),
    );
    const left = await asRoleIn('app_api', tenant.id, async (client) => {
      await client.query('DELETE FROM engage.story WHERE id = $1', [story]);
      const { rows } = await client.query<{ story_id: string }>(
        `SELECT story_id FROM engage.story_consent WHERE story_id = $1
         UNION ALL SELECT story_id FROM engage.story_picture WHERE story_id = $1
         UNION ALL SELECT story_id FROM engage.story_picture_person WHERE story_id = $1`,
        [story],
      );
      return rows;
    });
    expect(left).toEqual([]);
  });
});

describe('publishing', { timeout: 60_000 }, () => {
  it('is refused while a picture shows someone who has not agreed to it', async () => {
    for (const options of [{ coversPictures: false }, { namesPerson: false }]) {
      await expect(
        asMigratorIn(tenant.id, async (client) => {
          const { story } = await addStory(client, tenant, member, { ...options, publish: false });
          await publishStory(client, story, member);
        }),
      ).rejects.toThrow('has not agreed to their picture being used');
    }
  });

  it('is undone with the pictures let go, and the row kept', async () => {
    const down = await asMigratorIn(tenant.id, async (client) => {
      const added = await addStory(client, tenant, member);
      await client.query(
        `UPDATE engage.story SET state = 'withdrawn', withdrawal_reason = 'staff_decision'
          WHERE id = $1`,
        [added.story],
      );
      return added;
    });
    expect(await rowOf('engage.story_picture', down.picture)).toMatchObject({
      file_id: null,
      removed_at: expect.any(Date) as Date,
      alt_text: 'Two people planting a tree',
    });
    expect((await rowOf('app.file', down.file))?.['released_at']).toBeInstanceOf(Date);
  });
});

describe('engage.erase_subject()', { timeout: 60_000 }, () => {
  const CALL = 'SELECT engage.erase_subject($1) AS counts';

  it('refuses until the person is erased, and for any role but the worker', async () => {
    expect(await as('app_worker', CALL, [live.person])).toBe(STAYS);
    expect(await as('app_api', CALL, [live.person])).toBe(DENIED);
  });

  it("takes down and clears the stories the person is in, and nobody else's", async () => {
    const kept = await asMigratorIn(tenant.id, (client) => addStory(client, tenant, member));
    const request = await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, member, live.person),
    );
    expect((await erase(tenant, live.person, request)).code).toBeUndefined();
    const first = await callAs('app_worker', tenant, CALL, [live.person]);
    expect(first.row).toEqual({
      counts: { 'engage.story': 1, 'engage.story_picture': 1, 'engage.service_person': 0 },
    });
    expect(await rowOf('engage.story', live.story)).toMatchObject({
      state: 'withdrawn',
      withdrawal_reason: 'person_gone',
      title: 'erased',
      body: '',
    });
    expect(await rowOf('engage.story_picture', live.picture)).toMatchObject({
      file_id: null,
      alt_text: 'erased',
      caption: null,
    });
    expect(await rowOf('engage.story', kept.story)).toMatchObject({ state: 'published' });
    const again = await callAs('app_worker', tenant, CALL, [live.person]);
    expect(again.row).toEqual({
      counts: { 'engage.story': 0, 'engage.story_picture': 0, 'engage.service_person': 0 },
    });
  });

  it('leaves a draft that can be written again and published without them', async () => {
    const added = await asMigratorIn(tenant.id, (client) =>
      addStory(client, tenant, member, { publish: false }),
    );
    const request = await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, member, added.person),
    );
    expect((await erase(tenant, added.person, request)).code).toBeUndefined();
    const { row } = await callAs('app_worker', tenant, CALL, [added.person]);
    expect(row).toEqual({
      counts: { 'engage.story': 1, 'engage.story_picture': 1, 'engage.service_person': 0 },
    });
    expect(await rowOf('engage.story_picture', added.picture)).toBeUndefined();
    expect((await rowOf('app.file', added.file))?.['released_at']).toBeInstanceOf(Date);

    await asMigratorIn(tenant.id, async (client) => {
      await client.query('DELETE FROM engage.story_consent WHERE id = $1', [added.consent]);
      await publishStory(client, added.story, member);
    });
    expect(await rowOf('engage.story', added.story)).toMatchObject({ state: 'published' });
  });
});
