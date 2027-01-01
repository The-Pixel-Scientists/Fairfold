// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Two people saving one part of an application or a grant from the same copy
// of it (ADR 0089): the second is refused with nothing changed, and may save
// from the copy the first left.

import { randomUUID } from 'node:crypto';

import { staleProblem } from '@pixel-scientists/domain/api';
import { expect } from 'vitest';

import { answer, type Problem, type ProgrammeApi } from './programme-api.ts';
import type { Member } from './settings-api.ts';

interface Timed {
  readonly updatedAt?: string | null;
}

export async function expectOlderCopyRefused<Read = Timed, Saved = Read>(
  t: Pick<ProgrammeApi, 'send'>,
  {
    member,
    url,
    read = url,
    bodies: [first, second],
    timeOf = (copy) => (copy as Timed).updatedAt,
    savedAt = timeOf as unknown as (saved: Saved) => string | null | undefined,
  }: {
    readonly member: Member;
    /** Where it is saved, and read unless `read` says otherwise. */
    readonly url: string;
    readonly read?: string;
    /** What the first person sends, then the second. */
    readonly bodies: readonly [object, object];
    /** When the copy read was last changed, and the one the save answers, where that is not `updatedAt`. */
    readonly timeOf?: (read: Read) => string | null | undefined;
    readonly savedAt?: (saved: Saved) => string | null | undefined;
  },
): Promise<void> {
  const reading = () => answer<Read>(t.send(member, 'GET', read, undefined, member.app));
  const save = (body: object, openedAt: string | null | undefined) => {
    expect(openedAt, `${url} says when its copy last changed`).toEqual(expect.any(String));
    return t.send(member, 'PUT', url, body, member.app, null, randomUUID(), {
      'opened-at': openedAt ?? '',
    });
  };
  const opened = timeOf(await reading());
  const saved = await answer<Saved>(save(first, opened));
  const left = await reading();
  expect(savedAt(saved), `${url} answers the time a read gives`).toBe(timeOf(left));

  expect(await answer<Problem>(save(second, opened), 409)).toMatchObject({
    type: staleProblem.type,
    detail: staleProblem.detail,
  });
  expect(await reading()).toEqual(left);

  await answer(save(second, timeOf(left)));
}
