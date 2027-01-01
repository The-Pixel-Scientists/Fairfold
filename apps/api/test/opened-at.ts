// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What every save that checks its copy must do (ADR 0089): go through from
// the copy as it stands, and, from one that has been saved since, be refused
// with nothing written.

import { randomUUID } from 'node:crypto';

import { staleProblem } from '@pixel-scientists/domain/api';
import { expect } from 'vitest';

import { answer, type Problem, type ProgrammeApi } from './programme-api.ts';
import type { Member } from './settings-api.ts';

type Response = Parameters<typeof answer>[0];

/** A change sent as a form does, with when the copy it was made from last changed. */
export const savingFrom =
  (t: ProgrammeApi, member: Member, url: string, method: 'PUT' | 'PATCH' = 'PUT') =>
  (body: unknown, openedAt: string | undefined): Response =>
    t.send(
      member,
      method,
      url,
      body,
      member.app,
      new Date(),
      randomUUID(),
      openedAt === undefined ? {} : { 'opened-at': openedAt },
    );

export async function expectRecordChanged(response: Response): Promise<void> {
  expect(await answer<Problem>(response, 409)).toMatchObject({
    type: staleProblem.type,
    detail: staleProblem.detail,
  });
}

/**
 * Saves from the copy as it stands, then from that same copy again, then from
 * the new one. `read` answers the record, and `at` finds its time in it.
 */
export async function expectChecksItsCopy<T>({
  read,
  save,
  at,
}: {
  readonly read: () => Promise<T>;
  /** `turn` is 1, 2 or 3, for a body that differs each time. */
  readonly save: (openedAt: string | undefined, turn: number) => Response;
  readonly at: (record: T) => string | null | undefined;
}): Promise<void> {
  const opened = at(await read());
  expect(opened).toEqual(expect.any(String));
  await answer(save(opened ?? '', 1));
  const saved = await read();
  expect(at(saved)).not.toBe(opened);
  await expectRecordChanged(save(opened ?? '', 2));
  expect(await read()).toEqual(saved);
  await answer(save(at(saved) ?? '', 3));
  expect(await read()).not.toEqual(saved);
}
