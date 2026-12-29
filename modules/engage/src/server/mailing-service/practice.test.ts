// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from 'node:crypto';

import { expect, it } from 'vitest';

import { practiceClient } from './practice.ts';

it('takes everyone, has them once they are sent, and says nobody ever left', async () => {
  const practice = practiceClient((words) => createHash('md5').update(words).digest('hex'));
  const [first] = await practice.audiences();
  const audience = practice.audience(first?.id ?? '');
  const id = practice.idOf('ada@example.org');
  expect(id).toBe(practice.idOf(' ADA@example.org'));
  expect(id).not.toContain('ada');
  expect(await audience.find(id, false)).toBeNull();
  expect(await audience.find(id, true)).toMatchObject({ standing: 'subscribed' });
  expect((await audience.leftSince(new Date(), null)).changes).toEqual([]);
});
