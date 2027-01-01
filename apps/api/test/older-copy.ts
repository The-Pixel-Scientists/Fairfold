// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Two people saving from one copy of a record (ADR 0089), for the routes that
// refuse the second. One call proves a route: each module's own tests make the
// record and say what the two of them change.

import { staleProblem } from '@pixel-scientists/domain/api';
import { expect } from 'vitest';

import type { ProgrammeApi } from './programme-api.ts';
import type { Member } from './settings-api.ts';

/** A request as the member saving, with the time of the copy a save was made from. */
type Send = (
  method: 'GET' | 'PUT',
  url: string,
  body?: object,
  headers?: Readonly<Record<string, string>>,
) => Promise<{ readonly statusCode: number; readonly body: string }>;

/** For the tests that start the whole API with startProgrammeApi(). */
export const sending =
  (
    t: Pick<ProgrammeApi, 'send'>,
    member: Member,
    {
      app = member.app,
      recentAuthAt = null,
    }: { app?: Member['app']; recentAuthAt?: Date | null } = {},
  ): Send =>
  (method, url, body, headers) =>
    t.send(member, method, url, body, app, recentAuthAt, undefined, headers);

interface Saves<Read, Saved> {
  /** Where the record is saved, and read unless `read` says otherwise. */
  readonly url: string;
  readonly read?: string;
  /** What the first person sends, then the second. */
  readonly bodies: readonly [object, object];
  /** When the copy read was last changed, and the copy the save answered, where that is not their own `updatedAt`. */
  readonly timeOf?: (read: Read) => string | null | undefined;
  readonly savedAt?: (saved: Saved) => string | null | undefined;
}

/** The second save is refused and changes nothing, then goes through from the copy the first left. */
export async function expectOlderCopyRefused<Read = { updatedAt?: string | null }, Saved = Read>(
  send: Send,
  {
    url,
    read = url,
    bodies: [first, second],
    timeOf = (copy) => (copy as { updatedAt?: string | null }).updatedAt,
    savedAt = timeOf as unknown as (saved: Saved) => string | null | undefined,
  }: Saves<Read, Saved>,
): Promise<Saved> {
  const answered = async <T>(sent: ReturnType<Send>, status = 200): Promise<T> => {
    const { statusCode, body } = await sent;
    expect(statusCode, body).toBe(status);
    return JSON.parse(body) as T;
  };
  const reading = () => answered<Read>(send('GET', read));
  const save = (body: object, openedAt: string | null | undefined) => {
    expect(openedAt, `${url} says when its copy last changed`).toEqual(expect.any(String));
    return send('PUT', url, body, { 'opened-at': openedAt ?? '' });
  };
  const opened = timeOf(await reading());
  const saved = await answered<Saved>(save(first, opened));
  const left = await reading();

  expect(await answered<{ type: string }>(save(second, opened), 409)).toMatchObject({
    type: staleProblem.type,
  });
  expect(await reading()).toEqual(left);

  expect(savedAt(saved), `${url} answers the time a read gives`).toBe(timeOf(left));
  return answered<Saved>(save(second, savedAt(saved)));
}
