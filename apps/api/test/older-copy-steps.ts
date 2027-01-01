// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Two people saving one record from the same copy of it (ADR 0089): the
// second is refused with nothing changed, and may save once they have read
// what the first left. For any route that refuses a stale save.

import { staleProblem } from '@pixel-scientists/domain/api';
import { expect } from 'vitest';

interface Answered {
  readonly statusCode: number;
  readonly body: string;
  readonly json: () => unknown;
}

const updatedAt = (record: unknown) => (record as { updatedAt?: string | null }).updatedAt;

export async function expectOlderCopyRefused<T>({
  read,
  save,
  timeOf = updatedAt,
  savedTime = updatedAt,
}: {
  /** The record as it is now. */
  readonly read: () => Promise<T>;
  /** Sends one of two different changes, made from the copy last changed at `openedAt`. */
  readonly save: (which: 'first' | 'second', openedAt: string) => Promise<Answered>;
  /** When a record that was read last changed. */
  readonly timeOf?: (record: T) => string | null | undefined;
  /** When a save's answer says the record last changed. */
  readonly savedTime?: (answer: unknown) => string | null | undefined;
}): Promise<void> {
  const opened = timeOf(await read());
  expect(opened).toEqual(expect.any(String));

  const first = await save('first', opened as string);
  expect(first.statusCode, first.body).toBe(200);
  const left = await read();
  expect(savedTime(first.json())).toBe(timeOf(left));
  expect(timeOf(left)).not.toBe(opened);

  const refused = await save('second', opened as string);
  expect(refused.statusCode, refused.body).toBe(409);
  expect(refused.json()).toMatchObject({ type: staleProblem.type, detail: staleProblem.detail });
  expect(await read()).toEqual(left);

  const second = await save('second', timeOf(left) as string);
  expect(second.statusCode, second.body).toBe(200);
}
